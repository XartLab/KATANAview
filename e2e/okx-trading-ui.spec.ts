// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

let fake: FakeOkx | null = null
let service: ChildProcess | null = null
let dir = ''

async function startOkxService(): Promise<Handoff> {
  fake ??= await startFakeOkx()
  fake.account.setConfig({ perm: 'read_only,trade' })
  if (!dir) {
    dir = join(tmpdir(), `katana-e2e-okx-ui-${randomUUID()}`)
    await mkdir(dir, { mode: 0o700 })
    await mkdir(join(dir, 'data'))
  }
  const handoffFile = join(dir, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: APP_ORIGIN,
        KATANA_DATA_DIR: join(dir, 'data'),
        KATANA_OKX: 'fake',
        KATANA_OKX_FAKE_URL: fake.url,
        KATANA_OKX_FAKE_WS: fake.wsUrl,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_ALPACA: 'off',
        KATANA_MACRO: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(handoffFile)
  if (!handoff) throw new Error('服务没写交接文件')
  return handoff
}

async function stopOkxService() {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
}

test.afterEach(async () => {
  await stopOkxService()
  await fake?.close()
  fake = null
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

// OKX 模拟盘经界面下单（#407 E）：整个应用连一个真的服务进程（KATANA_OKX=fake、带数据目录，台账落盘）和测试进程里的假 OKX（权限含交易）。
// 全程只走界面：账户面板空态里绑定 OKX、选 BTCUSDT 永续、下单面板挂一张远离市价的限价单、订单表里撤单、市价开多带止损、
// 仓位表里平仓、重启服务后订单与仓位不变也不多出。断言用户看到的文字与数字（订单表、仓位表、下单面板的回话、连接窗的「可以下单」）。
// 假 OKX 只证明我们按这套格式发、按这套格式读，真 OKX 要本机用模拟盘密钥实测（没有测）。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const clean = (texts: string[]) => texts.map((text) => text.replace(/\s+/g, ' ').trim())
const rowsOf = async (panel: Locator) =>
  clean(
    await Promise.all(
      (
        await panel
          .getByRole('row')
          .filter({ has: panel.page().getByRole('gridcell') })
          .all()
      ).map((row) => row.innerText()),
    ),
  )
const writes = (path: string) => fake!.account.writes().filter((item) => item.path === path)

async function openWithService(page: Page, handoff: Handoff) {
  await page.addInitScript(
    (endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    },
    { url: handoff.url, token: handoff.token },
  )
  await openApp(page)
}

test('经界面：绑定 OKX 模拟盘、限价单与撤单、市价开多带止损、平仓、重启后不变不重复', async ({ page }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openWithService(page, await startOkxService())

  // 1. 账户面板的空态：连接交易账户 → 连接窗里填假密钥、保存、连接；这把密钥带交易权限，行上写「可以下单」，没有提现警告
  const accounts = page.getByRole('region', { name: /^账户/ })
  await page.getByRole('tab', { name: /^账户/ }).click()
  await expect(accounts.getByText('还没有连接交易账户')).toBeVisible()
  await accounts.getByRole('button', { name: '连接交易账户' }).click()
  const dialog = page.getByRole('dialog')
  // 添加表单前先点 OKX 卡片；保存即连接
  const card = dialog.getByRole('button', { name: 'OKX 模拟盘', exact: true })
  if (await card.isVisible().catch(() => false)) await card.click()
  const form = dialog.getByRole('form', { name: '添加连接' })
  await form.getByLabel('API Key', { exact: true }).fill(FAKE_CREDENTIALS.apiKey)
  await form.getByLabel('Secret', { exact: true }).fill(FAKE_CREDENTIALS.apiSecret)
  await form.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await form.getByRole('button', { name: '连接', exact: true }).click()
  // 保存即连接：窗关上，账户面板里是这个模拟盘账户
  await expect(accounts).toContainText('OKX 模拟盘', { timeout: 20_000 })

  // 2. 图表选 BTCUSDT 永续，开下单面板：账户是这个模拟盘账户，带 DEMO 标
  const chart = page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()
  await chart
    .getByRole('button', { name: /选择品种/ })
    .first()
    .click()
  await page.keyboard.type('BTCUSDT')
  await page.getByRole('button', { name: /^BTCUSDT OKX 永续/ }).click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name: '下单面板', exact: true }).click()
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  await expect(ticket).toContainText('OKX 模拟盘')
  await expect(ticket).toContainText('DEMO')
  const orders = page.getByRole('region', { name: /^订单/ })
  const positions = page.getByRole('region', { name: /^仓位/ })
  const submit = async (button: RegExp) => {
    await ticket.getByRole('button', { name: button }).click()
    await page
      .getByRole('dialog', { name: /^确认/ })
      .getByRole('button', { name: /^(买入|卖出)$/ })
      .click()
  }

  // 3. 限价买入 3 张（一张 0.01 BTC，即 0.03），价格 50,000（远离 60,010 的市价）：下单面板回话、订单表出现这张挂单；
  //    交易所收到的是 3 张，不是 300 张（#1757 审查：「张」要乘面值才是请求里的基础币数量）
  await ticket.getByRole('button', { name: '限价', exact: true }).click()
  await ticket.getByLabel('限价', { exact: true }).fill('50000')
  await ticket.getByRole('combobox', { name: '数量单位' }).click()
  await page.getByRole('option', { name: '张', exact: true }).click()
  await ticket.getByLabel('数量', { exact: true }).fill('3')
  await submit(/^买入 BTCUSDT\.P/)
  await expect(ticket).toContainText('已提交：买 0.03', { timeout: 20_000 })
  await page.getByRole('tab', { name: /^订单/ }).click()
  await expect
    .poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 })
    .toMatch(/50,000.*0\.03|0\.03.*50,000/)
  expect(writes('/api/v5/trade/order')[0]!.body).toMatchObject({ instId: 'BTC-USDT-SWAP', sz: '3', px: '50000' })

  // 4. 订单表里撤单：这一行的状态变成已撤，假 OKX 收到一次撤单请求
  await orders.getByRole('button', { name: '撤单' }).first().click()
  await expect.poll(() => writes('/api/v5/trade/cancel-order').length, { timeout: 20_000 }).toBe(1)
  await expect.poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 }).toContain('已撤')

  // 5. 市价买入 0.02 带止损 58,000：仓位表有 0.02；订单表有止损子单
  await ticket.getByRole('button', { name: '市价', exact: true }).click()
  await ticket.getByLabel('数量', { exact: true }).fill('2')
  await ticket.getByRole('switch', { name: '设止损' }).click()
  await ticket.getByLabel('止损', { exact: true }).fill('58000')
  await submit(/^买入 BTCUSDT\.P/)
  await expect(ticket).toContainText('已提交：买 0.02', { timeout: 20_000 })
  await expect.poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 }).toContain('58,000')
  await page.getByRole('tab', { name: /^仓位/ }).click()
  await expect.poll(async () => (await rowsOf(positions)).join('\n'), { timeout: 20_000 }).toMatch(/0\.02/)
  expect(writes('/api/v5/trade/order')[1]!.body).toMatchObject({ ordType: 'market', sz: '2' })
  expect(writes('/api/v5/trade/order')[1]!.body).toHaveProperty('attachAlgoOrds')

  // 6. 仓位表里平仓：确认框写明会连带撤掉那张止损，确认后仓位清零，发给交易所的是只减仓的卖单
  await positions
    .getByRole('button', { name: /^平[^仓]*仓/ })
    .first()
    .click()
  const closing = page.getByRole('dialog', { name: '平仓' })
  await expect(closing).toContainText('0.02')
  await closing.getByRole('button', { name: '平仓', exact: true }).click()
  await expect.poll(() => writes('/api/v5/trade/order').length, { timeout: 20_000 }).toBe(3)
  expect(writes('/api/v5/trade/order')[2]!.body).toMatchObject({ side: 'sell', sz: '2', reduceOnly: true })
  await expect(positions).toContainText('这个账户现在没有持仓', { timeout: 20_000 })

  // 7. 重启服务（台账在磁盘上）：订单表的行数不变、仓位仍然为零，重连交易所之后也不多出重复的单
  await page.getByRole('tab', { name: /^订单/ }).click()
  const before = await rowsOf(orders)
  expect(before.length).toBeGreaterThanOrEqual(3)
  await stopOkxService()
  const context = page.context()
  await page.close()
  const again = await context.newPage()
  again.on('pageerror', (error) => errors.push(error.message))
  await openWithService(again, await startOkxService())
  // 服务重启后账户断开着（订单表照台账显示，标「数据可能过期」）；从下单面板的空态进连接窗重连
  await again
    .getByRole('region', { name: /^下单面板/ })
    .getByRole('button', { name: '连接交易账户' })
    .click()
  const row2 = again.getByRole('dialog').getByRole('listitem', { name: 'OKX 模拟盘', exact: true })
  // 单独起的服务的密钥保险箱在内存里（没有桌面外壳的主密钥），重启后要重新填一次；订单与仓位在台账里，不受影响
  await row2.getByRole('button', { name: '设置 OKX 模拟盘' }).click()
  const settings = again.getByRole('dialog').getByRole('form', { name: '设置 OKX 模拟盘' })
  await settings.getByLabel('API Key', { exact: true }).fill(FAKE_CREDENTIALS.apiKey)
  await settings.getByLabel('Secret', { exact: true }).fill(FAKE_CREDENTIALS.apiSecret)
  await settings.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await settings.getByRole('button', { name: '保存' }).click()
  // 连接是开着的：密钥补上保存，账户通道自己打开，不用断开再连
  await expect(row2.getByRole('img', { name: '能否下单：可以下单', exact: true })).toBeVisible({ timeout: 20_000 })
  await again.keyboard.press('Escape')
  await again.getByRole('tab', { name: /^订单/ }).click()
  // browser-practice-allow fixed-wait: 证明切到订单页 3 秒内列表不变（负向断言，要覆盖账户通道的一轮同步），没有「没发生」的状态可等
  await again.waitForTimeout(3000)
  expect(await rowsOf(again.getByRole('region', { name: /^订单/ }))).toEqual(before)
  await again.getByRole('tab', { name: /^仓位/ }).click()
  await expect(again.getByRole('region', { name: /^仓位/ })).toContainText('这个账户现在没有持仓')
  expect(writes('/api/v5/trade/order')).toHaveLength(3)

  expect(errors).toEqual([])
})

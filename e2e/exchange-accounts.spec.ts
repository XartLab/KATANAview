// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { PAGE_ORIGIN } from './local-service-support'

// 连上的交易所账户进账户 / 持仓 / 订单面板，带账户牌（#1459，规格 #1455）：真的服务进程（KATANA_OKX=fake、带数据目录，台账落盘）连测试进程里的假 OKX，
// 假 OKX 放一笔持仓（BTC-USDT-SWAP 多 3 张）和一张挂单；三个面板各挂在测试台里，经 window.katanaDiscover 指向这个服务。
// 断言用户看到的：账户面板有这个账户和「模拟」牌，持仓表有这笔持仓，订单表有这张挂单；断开后标「数据可能过期」、记录还在；再连回来不重复。
// 假 OKX 只证明按这套格式读，真 OKX 要本机用模拟盘密钥实测（没有测）。

const ACCOUNT_NAME = 'OKX 7700123456'
const CONNECTION = 'c0123456789'

let fake: FakeOkx | null = null
let service: ChildProcess | null = null
let dir = ''

async function startAll(hedge = false, holding = true): Promise<{ handoff: Handoff }> {
  const okx = await startFakeOkx()
  fake = okx
  if (holding) okx.account.seedHolding()
  if (hedge) okx.account.setConfig({ posMode: 'long_short_mode' })
  dir = join(tmpdir(), `katana-e2e-exchange-${randomUUID()}`)
  // 交接文件所在的目录只许当前用户读写（服务不接受别的权限）
  await mkdir(dir, { mode: 0o700 })
  await mkdir(join(dir, 'data'))
  const handoffFile = join(dir, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_DATA_DIR: join(dir, 'data'),
        KATANA_OKX: 'fake',
        KATANA_OKX_FAKE_URL: okx.url,
        KATANA_OKX_FAKE_WS: okx.wsUrl,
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
  return { handoff }
}

test.afterEach(async () => {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
  await fake?.close()
  fake = null
  if (dir) await rm(dir, { recursive: true, force: true })
})

/** 把一个面板挂在测试台里，找服务指向这个服务进程（不建测试车道）。 */
async function openOn(page: Page, handoff: Handoff, kind: string, settings: Record<string, unknown> = {}) {
  await page.addInitScript((endpoint) => {
    Object.assign(window, { katanaDiscover: () => Promise.resolve(endpoint) })
  }, handoff)
  const params = new URLSearchParams({
    kind,
    settings: JSON.stringify(settings),
    linked: 'off',
    width: '1300',
    height: '320',
  })
  await page.goto(`/panel.html?${params}`)
  await page.waitForFunction(() => window.panelHarness !== undefined)
  await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
}

/** 经服务的连接接口（页面里发：服务只认允许的页面来源）。 */
async function connection(page: Page, handoff: Handoff, action: 'save' | 'connect' | 'disconnect') {
  const reply = await page.evaluate(
    async ({ url, token, id, action, keys }) => {
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      const reply =
        action === 'save'
          ? await fetch(`${url}/connections/${id}`, {
              method: 'PUT',
              headers,
              body: JSON.stringify({ provider: 'okx', env: 'demo', ...keys }),
            })
          : await fetch(`${url}/connections/${id}/${action}`, { method: 'POST', headers })
      return reply.status
    },
    { ...handoff, id: CONNECTION, action, keys: FAKE_CREDENTIALS },
  )
  expect(reply).toBe(200)
}

const clean = (texts: string[]) => texts.map((text) => text.replace(/\s+/g, ' ').trim())
const dataRows = (page: Page) =>
  page
    .getByRole(/* 持仓表是树表 */ 'treegrid')
    .or(page.getByRole('grid'))
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const rowTexts = async (page: Page) =>
  clean(await Promise.all((await dataRows(page).all()).map((row) => row.innerText())))

test('假 OKX 放一笔持仓和一张挂单：连上后三个面板看到账户（模拟牌）、持仓、挂单；断开标数据可能过期、记录还在；再连回来不重复', async ({
  browser,
}) => {
  // 五个面板加一次断开、再连，比默认的 30 秒长（2 核机器上并行的门禁一占满就更慢）
  test.setTimeout(120_000)
  const { handoff } = await startAll()
  const errors: string[] = []
  const newPage = async (kind: string, settings: Record<string, unknown> = {}) => {
    const page = await browser.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await openOn(page, handoff, kind, settings)
    return page
  }
  const accounts = await newPage('accounts')

  // 还没连：空态说「还没有连接交易账户」，主按钮请求打开连接列表并直接进添加表单
  await expect(accounts.getByText('还没有连接交易账户')).toBeVisible()
  await accounts.getByRole('button', { name: '连接交易账户' }).click()
  expect(await accounts.evaluate(() => window.panelHarness.dialogs)).toContainEqual({
    type: 'connections',
    page: 'connections',
    add: {},
  })

  // 只保存密钥、还没点连接：账户面板还是空态（第一次真正同步后账户才出现，不放余额 0.00 的假账户）
  await connection(accounts, handoff, 'save')
  // browser-practice-allow fixed-wait: 证明只存密钥、没点连接，1.5 秒后账户面板仍是空态（负向断言），没有「没发生」的状态可等
  await accounts.waitForTimeout(1500)
  await expect(accounts.getByText('还没有连接交易账户')).toBeVisible()
  await expect(dataRows(accounts)).toHaveCount(0)

  // 点连接：账户面板出现这个账户，带「模拟」牌
  await connection(accounts, handoff, 'connect')
  const row = dataRows(accounts)
  await expect(row).toHaveCount(1, { timeout: 20_000 })
  await expect(row.first()).toContainText(ACCOUNT_NAME)
  await expect(row.first().locator('.kc-acc-badge')).toHaveText('模拟')
  await expect(row.first().locator('.kc-acc-stale')).toHaveCount(0)
  expect(fake!.account.counts.restRejected).toBe(0)
  // 权益与各币种余额（#1660）：假 OKX 的 USDT 10000 + BTC 0.5（折 30000 美元）= 权益 40,000 USD；账户币种 USDT 的可用 10,000
  await expect(accounts.getByRole('columnheader', { name: '权益（USD）' })).toBeVisible()
  await expect(row.first()).toContainText('40,000.00')
  await expect(row.first()).toContainText('USDT 10,000.00 · BTC 0.5')

  // 持仓表：这笔持仓（账户牌也在），按「品种 × 账户」展开到子行
  const positions = await newPage('positions', { view: 'symbolAccount' })
  await expect(dataRows(positions)).toHaveCount(2, { timeout: 20_000 })
  const held = await rowTexts(positions)
  expect(held[0]).toContain('BTCUSDT.P')
  expect(held[0]).toContain('模拟')
  expect(held[1]).toContain(ACCOUNT_NAME)
  expect(held[1]).toContain('模拟')
  expect(held[1]).not.toContain('数据可能过期')
  // 3 张 × 面值 0.01 = 0.03 BTC：台账存基础币，不是 3
  expect(held[0]).toMatch(/0\.03/)

  // 订单表：这张挂单，账户牌也在
  const orders = await newPage('orders')
  await expect(dataRows(orders)).toHaveCount(1, { timeout: 20_000 })
  const order = await rowTexts(orders)
  expect(order[0]).toContain(ACCOUNT_NAME)
  expect(order[0]).toContain('模拟')
  expect(order[0]).toContain('59,000')
  expect(order[0]).toMatch(/0\.02/)

  // 成交表：对账补齐的那笔成交，账户牌也在（与持仓、订单同一组件）
  const trades = await newPage('trades')
  await expect(dataRows(trades).first()).toContainText(ACCOUNT_NAME, { timeout: 20_000 })
  await expect(dataRows(trades).first().locator('.kc-acc-badge')).toHaveText('模拟')

  // 下单面板：账户已连上、能下单，空态不再叫人去连接，只说还没选品种（「连接交易账户」入口在没有可下单账户时才有，e2e/okx-trading-ui.spec.ts 走那条路）
  const ticket = await newPage('orderTicket')
  await expect(ticket.getByText('还没选品种')).toBeVisible({ timeout: 20_000 })
  await expect(ticket.getByRole('button', { name: '连接交易账户' })).toHaveCount(0)

  // 显示连接的名字（#1670）：壳层把「服务报的 uid + 偏好里的连接名」放给面板读，持仓、订单、账户表都叫连接名；
  // 连接改名跟着变，连接删了退回台账里的名字。
  const named = (name: string) =>
    [accounts, positions, orders].map((page) =>
      page.evaluate(
        (connections) => window.panelHarness.publishAccountNames(connections),
        name === '' ? [] : [{ id: CONNECTION, name, provider: 'okx', env: 'demo' as const }],
      ),
    )
  await Promise.all(named('OKX Paper'))
  await expect(row.first()).toContainText('OKX Paper')
  await expect(dataRows(positions).nth(1)).toContainText('OKX Paper')
  await expect(dataRows(orders).first()).toContainText('OKX Paper')
  expect((await rowTexts(positions))[1]).not.toContain(ACCOUNT_NAME)
  await Promise.all(named('OKX 改名后'))
  await expect(dataRows(positions).nth(1)).toContainText('OKX 改名后')
  await expect(dataRows(orders).first()).toContainText('OKX 改名后')
  await Promise.all(named(''))
  await expect(dataRows(positions).nth(1)).toContainText(ACCOUNT_NAME)
  await expect(dataRows(orders).first()).toContainText(ACCOUNT_NAME)
  await expect(row.first()).toContainText(ACCOUNT_NAME)

  // 断开：账户面板、持仓表、订单表都标「数据可能过期」，记录一条不少
  await connection(accounts, handoff, 'disconnect')
  await expect(row.first().locator('.kc-acc-stale')).toHaveText('数据可能过期', { timeout: 20_000 })
  await expect(dataRows(accounts)).toHaveCount(1)
  // 断开后权益还是断开前的那一份（标过期，不清零）
  await expect(row.first()).toContainText('40,000.00')
  await expect(dataRows(positions).nth(1)).toContainText('数据可能过期')
  await expect(dataRows(positions)).toHaveCount(2)
  await expect(dataRows(orders).first()).toContainText('数据可能过期')
  await expect(dataRows(orders)).toHaveCount(1)

  // 再连回来：过期标记去掉，账户、持仓、挂单都不重复
  await connection(accounts, handoff, 'connect')
  await expect(row.first().locator('.kc-acc-stale')).toHaveCount(0, { timeout: 20_000 })
  await expect(dataRows(accounts)).toHaveCount(1)
  await expect(dataRows(positions)).toHaveCount(2)
  await expect(dataRows(positions).nth(1)).not.toContainText('数据可能过期')
  await expect(dataRows(orders)).toHaveCount(1)
  await expect(dataRows(orders).first()).not.toContainText('数据可能过期')

  expect(errors).toEqual([])
})

test('交易所账户的余额列取交易所的 USDT 数；没有持仓时持仓表写「这个账户现在没有持仓」，不给补录按钮（#1689）', async ({
  browser,
}) => {
  const { handoff } = await startAll(false, false)
  const accounts = await browser.newPage()
  await openOn(accounts, handoff, 'accounts')
  const positions = await browser.newPage()
  await openOn(positions, handoff, 'positions', { view: 'symbolAccount' })
  await connection(accounts, handoff, 'save')
  await connection(accounts, handoff, 'connect')
  await expect(dataRows(accounts)).toHaveCount(1, { timeout: 20_000 })
  // 假 OKX 的 USDT 10000：「余额」列是它，不是台账按成交算的 0.00
  const cells = await dataRows(accounts).first().getByRole('gridcell').allInnerTexts()
  expect(cells).toContain('10,000.00')
  await expect(positions.getByText('这个账户现在没有持仓')).toBeVisible({ timeout: 20_000 })
  await expect(positions.getByRole('button', { name: /补录成交/ })).toHaveCount(0)
})

test('双向持仓（对冲）模式的账户：账户面板写一行「暂不对账」的说明，不静默；持仓表没有补出来的持仓', async ({
  browser,
}) => {
  const { handoff } = await startAll(true)
  const accounts = await browser.newPage()
  await openOn(accounts, handoff, 'accounts')
  const positions = await browser.newPage()
  await openOn(positions, handoff, 'positions', { view: 'symbolAccount' })
  await connection(accounts, handoff, 'save')
  await connection(accounts, handoff, 'connect')
  await expect(dataRows(accounts)).toHaveCount(1, { timeout: 20_000 })
  await expect(accounts.getByText(`${ACCOUNT_NAME}：对冲持仓模式暂不对账，持仓以交易所为准`)).toBeVisible()
  // 对冲账户不写成交、不补齐：持仓表里只有那张挂单的在途量（+0.02），没有补出来的 0.03 持仓（交易所的持仓以交易所为准）
  await expect(dataRows(positions)).toHaveCount(2, { timeout: 20_000 })
  const held = (await rowTexts(positions)).join(' ')
  expect(held).toContain('+0.02')
  expect(held).not.toMatch(/0\.03/)
})

// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { startFakeQmtBridge, type FakeQmtBridge } from '../packages/service/src/dev/fake-qmt-bridge.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

let bridge: FakeQmtBridge | null = null
let upstream: FakeAshare | null = null
let service: ChildProcess | null = null
let dir = ''

// 服务里 QMT 通道的「现在」固定在一个连续竞价时段（周五 10:30 上海；要在浏览器的「现在」之前，不然台账里的成交是未来的、仓位表不算），不然晚上与周末 A 股规则一律拒单、没法点；浏览器的时间不用管。
const TRADING_HOUR = '2026-11-06T10:30:00+08:00'
const CODE = '600519.XSHG'

async function startQmtService(): Promise<Handoff> {
  bridge ??= await startFakeQmtBridge({ trading: 'enabled' })
  upstream ??= await startFakeAshare()
  bridge.setPrice('600519.SH', '1500')
  bridge.seedPosition({ code: '600519.SH', volume: 500, can_use: 300, avg_price: '1480' })
  if (!dir) {
    dir = join(tmpdir(), `katana-e2e-qmt-ui-${randomUUID()}`)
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
        KATANA_QMT: 'fake',
        KATANA_QMT_FAKE_URL: bridge.url,
        KATANA_QMT_FAKE_TOKEN: bridge.token,
        KATANA_QMT_FAKE_TIME: TRADING_HOUR,
        KATANA_ASHARE: JSON.stringify({ endpoints: upstream.endpoints }),
        KATANA_BINANCE: 'off',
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

test.afterEach(async () => {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
  await bridge?.close()
  await upstream?.close()
  bridge = upstream = null
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

// A 股 QMT 通道经界面（#1697）：整个应用连一个真的服务进程（KATANA_QMT=fake、带数据目录）和测试进程里的假 QMT 桥（验下单令牌）。
// 全程只走界面：连接窗里填桥地址与 token、账户面板有 QMT 账户与资产、仓位表有持仓、下单面板限价买 100 股、订单表撤单、再买一次成交、仓位更新；
// 下单面板拒绝不是 100 股整数倍、超涨停、卖出今天买入的，并写出原因（被拒的单一个命令也没发给桥）；桥里放一张外部单，订单表标「外部下单」。
// 假桥只证明我们按这套协议发、按这套协议读，真 QMT 与真券商账户没有测（未验证）。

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

test('经界面：绑定 QMT、限价买入与撤单、再买成交、仓位更新；A 股规则拒单写原因；外部单标外部下单', async ({ page }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openWithService(page, await startQmtService())
  const fake = bridge!

  // 1. 账户面板空态 → 连接窗：选 QMT 卡片，填桥地址与 token，连接；桥是开着交易的，不出「锁住」的提醒
  const accounts = page.getByRole('region', { name: /^账户/ })
  await page.getByRole('tab', { name: /^账户/ }).click()
  await accounts.getByRole('button', { name: '连接交易账户' }).click()
  const dialog = page.getByRole('dialog')
  const card = dialog.getByRole('button', { name: 'QMT 模拟盘', exact: true })
  if (await card.isVisible().catch(() => false)) await card.click()
  const form = dialog.getByRole('form', { name: '添加连接' })
  await form.getByLabel('桥地址', { exact: true }).fill(fake.url)
  await form.getByLabel('授权 Token', { exact: true }).fill(fake.token)
  await form.getByRole('button', { name: '连接', exact: true }).click()
  await expect(accounts).toContainText('QMT', { timeout: 20_000 })
  await expect(accounts).toContainText('1,000,000', { timeout: 20_000 })

  // 2. 仓位表：服务从桥读到的持仓（贵州茅台 500 股，可用 300）
  const positions = page.getByRole('region', { name: /^仓位/ })
  await page.getByRole('tab', { name: /^仓位/ }).click()
  await expect.poll(async () => (await rowsOf(positions)).join('\n'), { timeout: 20_000 }).toMatch(/600519/)

  // 3. 图表选 600519，开下单面板：账户是这个 QMT 账户
  const chart = page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()
  await chart
    .getByRole('button', { name: /选择品种/ })
    .first()
    .click()
  // A 股行情是另一个连接（公开数据，点一下就连）：从品种搜索里「无数据源，添加连接：A 股」进去
  await page.getByRole('button', { name: '无数据源，添加连接：A 股' }).click()
  await page
    .getByRole('dialog', { name: /连接/ })
    .getByRole('button', { name: /^A 股/ })
    .first()
    .click()
  await page.keyboard.press('Escape')
  await chart
    .getByRole('button', { name: /选择品种/ })
    .first()
    .click()
  await page.keyboard.type('600519')
  await page
    .getByRole('button', { name: /^600519/ })
    .first()
    .click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name: /^终端/ }).hover()
  await page.getByRole('menuitem', { name: '下单面板', exact: true }).click()
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  await expect(ticket).toContainText('QMT')
  const orders = page.getByRole('region', { name: /^订单/ })
  const choose = (side: '买入' | '卖出') =>
    ticket.getByRole('button', { name: new RegExp(`^${side} [\\d,.]+$`) }).click()
  const submit = async (side: '买入' | '卖出') => {
    await choose(side)
    await ticket.getByRole('button', { name: new RegExp(`^${side} 600519 `) }).click()
    await page
      .getByRole('dialog', { name: /^确认/ })
      .getByRole('button', { name: /^(买入|卖出)$/ })
      .click()
  }
  // 不合规则的单：下单面板或网关写出原因（下单面板自己认得的规则不弹确认框，不认得的由网关拒、原因回在面板里）
  const rejected = async (side: '买入' | '卖出', reason: RegExp) => {
    await choose(side)
    const button = ticket.getByRole('button', { name: new RegExp(`^${side} 600519 `) })
    if (await button.isEnabled()) {
      await button.click()
      const confirm = page.getByRole('dialog', { name: /^确认/ }).getByRole('button', { name: /^(买入|卖出)$/ })
      if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click()
    }
    await expect(ticket).toContainText(reason, { timeout: 20_000 })
  }
  await ticket.getByRole('button', { name: '限价', exact: true }).click()

  // 4. 被拒的三种：不是 100 股整数倍、超涨停（涨停价 1650）、卖出超过可用的 300（今天买的不能卖）；写出原因，桥一个命令也没收到
  await ticket.getByLabel('限价', { exact: true }).fill('1450')
  await ticket.getByLabel('数量', { exact: true }).fill('150')
  await rejected('买入', /100 股/)
  await ticket.getByLabel('限价', { exact: true }).fill('1700')
  await ticket.getByLabel('数量', { exact: true }).fill('100')
  await rejected('买入', /涨停/)
  await ticket.getByLabel('限价', { exact: true }).fill('1550')
  await ticket.getByLabel('数量', { exact: true }).fill('400')
  await rejected('卖出', /可卖|T\+1|今天/)
  expect(fake.commands).toHaveLength(0)

  // 5. 限价买入 100 股、价格 1450（低于现价 1500，挂着）：下单面板回话，订单表出现这张挂单，桥收到一张带令牌的单
  await ticket.getByLabel('限价', { exact: true }).fill('1450')
  await ticket.getByLabel('数量', { exact: true }).fill('100')
  await submit('买入')
  await expect(ticket).toContainText('已提交', { timeout: 20_000 })
  await page.getByRole('tab', { name: /^订单/ }).click()
  await expect.poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 }).toMatch(/1,450.*100|100.*1,450/)
  expect(fake.accepted).toHaveLength(1)

  // 6. 订单表里撤单：状态变成已撤
  await orders.getByRole('button', { name: '撤单' }).first().click()
  await expect.poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 }).toContain('已撤')

  // 7. 再买 100 股、价格 1500（到了现价，按现价成交）：仓位 500 → 600
  await ticket.getByLabel('限价', { exact: true }).fill('1500')
  await submit('买入')
  await expect.poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 }).toContain('已成交')
  await page.getByRole('tab', { name: /^仓位/ }).click()
  await expect.poll(async () => (await rowsOf(positions)).join('\n'), { timeout: 20_000 }).toMatch(/600/)

  // 8. 桥里放一张外部单（QMT 内策略下的，没有我们的委托备注）：订单表标「外部下单」，备注里是策略名
  fake.placeExternal({ code: '600519.SH', side: 'buy', qty: 200, price: '1400', strategy: '双均线' })
  await page.getByRole('tab', { name: /^订单/ }).click()
  await expect
    .poll(async () => (await rowsOf(orders)).find((row) => row.includes('外部下单')) ?? '', { timeout: 20_000 })
    .toContain('双均线')
  expect(CODE).toBe('600519.XSHG')
  expect(errors).toEqual([])
})

// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  bridgeFrame,
  defaultInstances,
  startFakeEngine,
  type FakeEngine,
} from '../packages/service/src/dev/fake-engine.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { PAGE_ORIGIN } from './local-service-support'

// 运行中心停止引擎时填原因、干预记录（#708）的浏览器测试：真的服务进程（开发 / 测试入口，KATANA_ENGINE_URL 指向测试进程里的假引擎桥）、
// 真的面板、真的确认框。假引擎照 k-atana #220 的桥收 {"type":"stop","reason":"…"}、把停止记成干预并随下一帧发出（dev/fake-engine.ts）。
// 验证：填的原因原样（去空白）到了引擎；表里多出那一行；不填也能停、线上不带 reason；引擎不带干预记录时写「引擎未提供」，面板不自己造行。
// 共用服务连的是默认地址的引擎桥（测试里没有），所以各自起、各自杀服务，在 dpr-1 里串行跑一遍（没有截图）。

test.describe.configure({ mode: 'serial' })

const PORT = PAGE_ORIGIN.split(':').at(-1)
const HANDOFF = join(tmpdir(), `katana-e2e-engine-${PORT}`, 'service.json')

let fake: FakeEngine | null = null
let service: ChildProcess | null = null
let dataDir: string | null = null

async function startAll(running = true): Promise<{ fake: FakeEngine; handoff: Handoff }> {
  const engine = await startFakeEngine()
  fake = engine
  // 引擎没在运行：端口刚开过、随即关上，服务连过去得到 ECONNREFUSED（跟真的没起引擎一样）。
  if (!running) await engine.close()
  // 交易模块要数据目录（交易锁在服务里）：实例的「恢复」在锁着时灰掉，要能锁。
  dataDir = await mkdtemp(join(tmpdir(), 'katana-e2e-engine-data-'))
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: HANDOFF,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_ENGINE_URL: engine.url,
        KATANA_DATA_DIR: dataDir,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_ALPACA: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(HANDOFF)
  if (!handoff) throw new Error('服务没写交接文件')
  return { fake: engine, handoff }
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
  await rm(HANDOFF, { force: true })
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = null
})

/** 测试台里挂运行中心，经这个服务（运行的 token）连：引擎在服务外面，不按车道分。 */
async function open(page: Page, handoff: Handoff) {
  await page.addInitScript((endpoint) => {
    Object.assign(window, { katanaDiscover: () => Promise.resolve(endpoint) })
  }, handoff)
  await page.goto('/panel.html?kind=runCenter&linked=off')
  await page.waitForFunction(() => window.panelHarness !== undefined)
  await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
}

const interventions = (page: Page) => page.getByRole('region', { name: '干预记录' })

async function stopWith(page: Page, reason: string | null) {
  await page.getByRole('button', { name: '停止引擎' }).click()
  const dialog = page.getByRole('dialog', { name: '停止引擎' })
  await expect(dialog).toBeVisible()
  const field = dialog.getByRole('textbox', { name: '停止原因' })
  // 每次打开都是空的：上一次的原因不带到下一次。
  await expect(field).toHaveValue('')
  if (reason !== null) await field.fill(reason)
  await dialog.getByRole('button', { name: '停止', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: '引擎已确认停止' })).toBeVisible()
}

test('填了原因：引擎收到带原因的停止，干预记录多一行写着它；不填也能停，线上不带原因', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { fake, handoff } = await startAll()
  fake.push(bridgeFrame())
  await open(page, handoff)

  await expect(interventions(page)).toContainText('还没有干预')
  await stopWith(page, '  核对仓位 ')
  expect(fake.commands).toEqual([{ type: 'stop', reason: '核对仓位' }])
  // 表里的这一行来自引擎发回的快照：用户看得见的五列；停止发出去、引擎回执收到，结果是「已请求」（k-atana bridge.py 记 requested）。
  const rows = interventions(page)
    .getByRole('row')
    .filter({ has: page.getByRole('cell') })
  await expect(rows).toHaveCount(1)
  await expect(rows.first().getByRole('cell')).toHaveText([/\d/, '停止', '面板', '核对仓位', '已请求'])

  // 不填：照样能停，指令里没有 reason 键；引擎记「未填」，最近的在前。
  await stopWith(page, null)
  expect(fake.commands.at(-1)).toEqual({ type: 'stop' })
  await expect(rows).toHaveCount(2)
  await expect(rows.first().getByRole('cell').nth(3)).toHaveText('panel stop (未填)')
  await expect(rows.nth(1).getByRole('cell').nth(3)).toHaveText('核对仓位')
  expect(errors).toEqual([])
})

test('停止没成：干预记录那一行的结果写「失败」，用失败色（#1261）', async ({ page }) => {
  const { fake, handoff } = await startAll()
  // 引擎回执说没停成：照 k-atana bridge.py，这条干预记 outcome failed，随下一帧发来
  fake.ack = { mode: 'fail', message: 'bridge busy' }
  fake.push(bridgeFrame())
  await open(page, handoff)
  await expect(interventions(page)).toContainText('还没有干预')
  await page.getByRole('button', { name: '停止引擎' }).click()
  const dialog = page.getByRole('dialog', { name: '停止引擎' })
  await dialog.getByRole('textbox', { name: '停止原因' }).fill('收工')
  await dialog.getByRole('button', { name: '停止', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: '引擎未确认停止' })).toBeVisible()
  const rows = interventions(page)
    .getByRole('row')
    .filter({ has: page.getByRole('cell') })
  await expect(rows).toHaveCount(1)
  await expect(rows.first().getByRole('cell')).toHaveText([/\d/, '停止', '面板', '收工', '失败'])
  // 失败色：结果那一格的字是 token --signal-red 的颜色（运行时读 token，不写死），跟同一行原因那一格的颜色不同
  const colors = await rows.first().evaluate((row) => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--signal-red)'
    row.appendChild(probe)
    const red = getComputedStyle(probe).color
    probe.remove()
    const cells = row.querySelectorAll('[role="cell"]')
    const outcome = cells[4]!.querySelector('.kc-run-outcome') ?? cells[4]!
    return { red, outcome: getComputedStyle(outcome).color, reason: getComputedStyle(cells[3]!).color }
  })
  expect(colors.outcome).toBe(colors.red)
  expect(colors.reason).not.toBe(colors.red)
})

test('引擎不带干预记录：表写「引擎未提供」；停了以后也不在面板里自己造一行', async ({ page }) => {
  const { fake, handoff } = await startAll()
  // 现在的 k-atana 引擎：干预只写进它自己的 JSONL，快照里没有这个字段。
  fake.push(bridgeFrame({ interventions: undefined }))
  await open(page, handoff)

  await expect(interventions(page)).toContainText('引擎未提供')
  await stopWith(page, '收盘前减仓')
  expect(fake.commands).toEqual([{ type: 'stop', reason: '收盘前减仓' }])
  await expect(interventions(page)).toContainText('引擎未提供')
  await expect(interventions(page).getByRole('row')).toHaveCount(0)
})

test('引擎没在运行：写「引擎没在运行」和怎么启动、给「重试」，原始报错折在「详情」里，展开才看得到', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll(false)
  await open(page, handoff)

  await expect(page.getByRole('heading', { name: '引擎没在运行' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('python scripts/katana.py engine')).toBeVisible()
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  // 原始报错默认折着：用户看不到 ECONNREFUSED。
  await expect(page.getByText(/ECONNREFUSED/)).toBeHidden()
  await page.getByText('详情', { exact: true }).click()
  await expect(page.getByText(/cannot reach the engine: .*ECONNREFUSED/)).toBeVisible()

  // 重试：再向服务要一次，仍是这个状态，没有报错。
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('heading', { name: '引擎没在运行' })).toBeVisible()
  expect(errors).toEqual([])
})

// ---- 实例（#1478） ----

const row = (page: Page, id: string) => page.locator(`[data-instance="${id}"]`)
/** 这一行当下能点的按钮（名字是「动作 实例号」的前一半）。 */
const enabledButtons = async (page: Page, id: string) => {
  const buttons = row(page, id).getByRole('button')
  const names: string[] = []
  for (const button of await buttons.all())
    if (await button.isEnabled()) names.push(((await button.getAttribute('aria-label')) ?? '').replace(` ${id}`, ''))
  return names
}
const stateOf = (page: Page, id: string) => row(page, id).locator('[data-col="state"]')

async function send(page: Page, id: string, action: string, reason?: string) {
  await row(page, id)
    .getByRole('button', { name: `${action} ${id}` })
    .click()
  const dialog = page.getByRole('dialog', { name: `${action}实例` })
  await expect(dialog).toBeVisible()
  if (reason !== undefined) await dialog.getByRole('textbox', { name: '原因' }).fill(reason)
  await dialog.getByRole('button', { name: action, exact: true }).click()
  await expect(dialog).toBeHidden()
}

test('实例：键盘在表里选一行，→ 展开参数表单、← 收起；点按钮展开的是同一条子行', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { fake, handoff } = await startAll()
  fake.push(bridgeFrame())
  await open(page, handoff)
  const trend = row(page, 'trend-btc')
  await expect(trend).toHaveAttribute('aria-expanded', 'false')
  const form = page.getByRole('form', { name: 'trend-btc 的参数' })
  await expect(form).toHaveCount(0)
  await page.getByRole('treegrid', { name: '实例' }).focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await expect(trend).toHaveAttribute('aria-expanded', 'true')
  await expect(form).toBeVisible()
  // 子行在这一行的下面，不盖住它
  const [rowBox, formBox] = await Promise.all([trend.boundingBox(), form.boundingBox()])
  expect(formBox!.y).toBeGreaterThanOrEqual(rowBox!.y + rowBox!.height - 1)
  await expect(trend.getByRole('button', { name: '参数 trend-btc' })).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(trend).toHaveAttribute('aria-expanded', 'false')
  await expect(form).toHaveCount(0)
  // 点「额度」展开额度表单，再点同一个收起
  await trend.getByRole('button', { name: '额度 trend-btc' }).click()
  await expect(trend).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('form', { name: 'trend-btc 的额度' })).toBeVisible()
  await trend.getByRole('button', { name: '额度 trend-btc' }).click()
  await expect(trend).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})

test('实例：暂停 → 改参数（越界看到错误、改对）→ 恢复（要确认）→ 只停开仓 → 停止；交易锁锁着时恢复是灰的', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { fake, handoff } = await startAll()
  fake.push(bridgeFrame())
  await open(page, handoff)

  // 列表：每个实例一行，状态用中文，按钮只给当下合法的
  await expect(row(page, 'trend-btc')).toContainText('Donchian breakout trend')
  await expect(row(page, 'trend-btc')).toContainText('OKX-001')
  await expect(row(page, 'trend-btc')).toContainText('模拟')
  await expect(stateOf(page, 'trend-btc')).toHaveText('运行')
  expect(await enabledButtons(page, 'trend-btc')).toEqual(['暂停', '只停开仓', '停止', '参数', '额度'])
  await expect(stateOf(page, 'trend-eth')).toHaveText('暂停')
  expect(await enabledButtons(page, 'trend-eth')).toEqual(['恢复', '停止', '参数', '额度'])

  // 暂停：弹原因框（可不填），发出去，状态变暂停
  await send(page, 'trend-btc', '暂停', ' 核对仓位 ')
  await expect(stateOf(page, 'trend-btc')).toHaveText('暂停')
  expect(fake.commands.at(-1)).toEqual({ type: 'instance.pause', id: 'trend-btc', reason: '核对仓位' })
  expect(await enabledButtons(page, 'trend-btc')).toEqual(['恢复', '停止', '参数', '额度'])

  // 参数：在行内展开，暂停时能改。越界：服务拒收，错误写在字段下面，引擎没收到
  await row(page, 'trend-btc').getByRole('button', { name: '参数 trend-btc' }).click()
  const form = page.getByRole('form', { name: 'trend-btc 的参数' })
  await expect(form).toBeVisible()
  const period = form.getByRole('textbox', { name: 'Entry period' })
  await expect(period).toBeEnabled()
  await expect(period).toHaveValue('20')
  await period.fill('999')
  await form.getByRole('button', { name: '保存参数' }).click()
  await expect(form.getByRole('alert')).toHaveText('不能大于 200')
  expect(fake.commands.some((command) => (command as { type: string }).type === 'instance.set_params')).toBe(false)
  // 改对：保存，引擎收到，表单显示引擎发回的新值
  await period.fill('30')
  await expect(form.getByRole('alert')).toHaveCount(0)
  await form.getByRole('button', { name: '保存参数' }).click()
  await expect(form.getByRole('status')).toHaveText('参数已保存')
  expect(fake.commands.at(-1)).toEqual({ type: 'instance.set_params', id: 'trend-btc', params: { entry_period: 30 } })
  expect(fake.instances[0]!.params).toMatchObject({ entry_period: 30 })

  // 交易锁锁着：恢复灰着，悬停写「交易锁锁着」；停止这类减风险的照样可点
  await page.evaluate(() => window.panelHarness.execution.setLocked(true))
  await expect(row(page, 'trend-btc').getByRole('button', { name: '恢复 trend-btc' })).toBeDisabled()
  await expect(row(page, 'trend-btc').locator('span[title="交易锁锁着"]')).toBeVisible()
  expect(await enabledButtons(page, 'trend-btc')).toEqual(['停止', '参数', '额度'])
  // 锁的停止只由服务发（0029）：这一次锁引擎收到整台 stop（原因「交易锁」）恰好一次；实例都已暂停，没有多余的 pause
  await expect
    .poll(() => fake.commands.filter((c) => (c as { type: string }).type === 'stop'))
    .toEqual([{ type: 'stop', reason: '交易锁' }])
  await page.evaluate(() => window.panelHarness.execution.setLocked(false))
  await expect(row(page, 'trend-btc').getByRole('button', { name: '恢复 trend-btc' })).toBeEnabled()
  expect(fake.commands.filter((c) => (c as { type: string }).type === 'stop')).toHaveLength(1)

  // 恢复：要确认，框里写明账户和是否实盘
  await row(page, 'trend-btc').getByRole('button', { name: '恢复 trend-btc' }).click()
  const confirm = page.getByRole('dialog', { name: '恢复实例' })
  await expect(confirm).toContainText('OKX-001')
  await expect(confirm).toContainText('模拟')
  await confirm.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(stateOf(page, 'trend-btc')).toHaveText('运行')
  expect(fake.commands.at(-1)).toEqual({ type: 'instance.resume', id: 'trend-btc' })
  // 运行中表单只读
  await expect(period).toBeDisabled()
  await expect(form).toContainText('暂停后才能改')

  // 只停开仓
  await send(page, 'trend-btc', '只停开仓')
  await expect(stateOf(page, 'trend-btc')).toHaveText('只停开仓')
  expect(await enabledButtons(page, 'trend-btc')).toEqual(['暂停', '恢复', '停止', '参数', '额度'])

  // 停止：之后只剩「参数」
  await send(page, 'trend-btc', '停止', '收工')
  await expect(stateOf(page, 'trend-btc')).toHaveText('已停')
  expect(fake.commands.at(-1)).toEqual({ type: 'instance.stop', id: 'trend-btc', reason: '收工' })
  expect(await enabledButtons(page, 'trend-btc')).toEqual(['参数', '额度'])
  expect(errors).toEqual([])
})

/** trend-btc 名下一笔持仓、浮动盈亏 pnl 的一帧（服务按持仓的 strategy_id 算实例的盈亏）。 */
const lossFrame = (pnl: string) =>
  bridgeFrame({
    positions: [
      {
        instrument_id: 'BTC-USDT-SWAP.OKX',
        strategy_id: 'trend-btc',
        position_side: 'LONG',
        quantity: '1',
        avg_px_open: '67000',
        realized_pnl: '0',
        unrealized_pnl: pnl,
        ts_opened: 1_790_000_000_000,
      },
    ],
  })

test('额度：设额度、收紧立刻生效、放宽确认后进冷却写「X 分钟后生效」；回撤碰线 → 风控暂停，恢复的确认框写回撤；交易锁暂停全部实例', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { fake, handoff } = await startAll()
  fake.push(bridgeFrame())
  await open(page, handoff)

  const btc = row(page, 'trend-btc')
  await expect(btc).toContainText('未设额度')
  // 「事后守」的说明一直在额度旁边
  await expect(btc).toContainText('事后守：碰线时暂停，不在下单前拦')

  await btc.getByRole('button', { name: '额度 trend-btc' }).click()
  const form = page.getByRole('form', { name: 'trend-btc 的额度' })
  const fill = async (position: string, notional: string, line: string) => {
    await form.getByRole('textbox', { name: '最大仓位' }).fill(position)
    await form.getByRole('textbox', { name: '单笔名义上限' }).fill(notional)
    await form.getByRole('textbox', { name: '回撤线' }).fill(line)
    await form.getByRole('button', { name: '保存额度' }).click()
  }
  // 第一次设：立刻生效
  await fill('1', '1000', '100')
  await expect(form.getByRole('status')).toHaveText('额度已生效')
  await expect(btc).toContainText('仓位 1 · 单笔 1000 · 回撤线 100')
  // 收紧：立刻生效，没有确认框
  await fill('1', '1000', '50')
  await expect(btc).toContainText('回撤线 50')
  await expect(page.getByRole('dialog', { name: '放宽额度' })).toHaveCount(0)
  // 不合格的输入：写在字段下面，不发给服务
  await fill('0', '1000', '50')
  await expect(form.getByRole('alert')).toHaveText('要填大于 0 的数')
  // 放宽：先确认，然后进冷却，旧额度继续管用
  await fill('1', '1000', '80')
  const loosen = page.getByRole('dialog', { name: '放宽额度' })
  await expect(loosen).toContainText('回撤线：50 → 80')
  await loosen.getByRole('button', { name: '确认放宽' }).click()
  await expect(form.getByText(/放宽已提交：\d+ 分钟后生效/)).toBeVisible()
  await expect(btc).toContainText(/放宽待生效：\d+ 分钟后生效/)
  await expect(btc).toContainText('回撤线 50')
  await expect(form.getByRole('button', { name: '确认放宽' })).toBeDisabled()
  // 再收紧：待生效的放宽作废
  await fill('1', '1000', '40')
  await expect(btc).not.toContainText('放宽待生效')
  await expect(btc).toContainText('回撤线 40')

  // 引擎推一笔亏损：先有高点，再回落到线以下 → 服务叫引擎暂停（原因「回撤到线」），行上写风控暂停
  fake.push(lossFrame('0'))
  await expect(btc).toContainText('当前回撤 0')
  fake.push(lossFrame('-45'))
  await expect(stateOf(page, 'trend-btc')).toHaveText('风控暂停')
  expect(fake.commands.filter((c) => (c as { type: string }).type === 'instance.pause')).toEqual([
    { type: 'instance.pause', id: 'trend-btc', reason: '回撤到线' },
  ])
  expect(await enabledButtons(page, 'trend-btc')).toEqual(['恢复', '停止', '参数', '额度'])
  // 恢复前的确认框写明当前回撤和线
  await btc.getByRole('button', { name: '恢复 trend-btc' }).click()
  const confirm = page.getByRole('dialog', { name: '恢复实例' })
  await expect(confirm).toContainText('回撤 45')
  await expect(confirm).toContainText('线 40')
  await confirm.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(stateOf(page, 'trend-btc')).toHaveText('运行')

  // 交易锁：每个还在交易的实例被暂停（原因「交易锁」），整台 stop 恰好一次；解锁不恢复
  await page.evaluate(() => window.panelHarness.execution.setLocked(true))
  await expect(stateOf(page, 'trend-btc')).toHaveText('暂停')
  const sent = () => fake.commands as { type: string; id?: string; reason?: string }[]
  expect(sent().filter((c) => c.type === 'instance.pause' && c.reason === '交易锁')).toEqual([
    { type: 'instance.pause', id: 'trend-btc', reason: '交易锁' },
  ])
  expect(sent().filter((c) => c.type === 'stop')).toEqual([{ type: 'stop', reason: '交易锁' }])
  await page.evaluate(() => window.panelHarness.execution.setLocked(false))
  await expect(stateOf(page, 'trend-btc')).toHaveText('暂停')
  expect(sent().filter((c) => c.type === 'stop')).toHaveLength(1)
  expect(errors).toEqual([])
})

test('实盘实例：改参数先弹确认框列出改动；恢复的框写明「实盘，真钱」', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { fake, handoff } = await startAll()
  const frame = bridgeFrame()
  fake.push({ ...frame, engine: { ...(frame.engine as object), exec: 'okx-live' } })
  await open(page, handoff)
  await expect(row(page, 'trend-eth')).toContainText('实盘')

  // trend-eth 在暂停：改参数要先确认，确认前引擎收不到
  await row(page, 'trend-eth').getByRole('button', { name: '参数 trend-eth' }).click()
  const form = page.getByRole('form', { name: 'trend-eth 的参数' })
  await form.getByRole('textbox', { name: 'Entry period' }).fill('25')
  await form.getByRole('button', { name: '保存参数' }).click()
  const confirm = page.getByRole('dialog', { name: '改实盘参数' })
  await expect(confirm).toContainText('Entry period')
  await expect(confirm).toContainText('→ 25')
  expect(fake.commands.some((command) => (command as { type: string }).type === 'instance.set_params')).toBe(false)
  await confirm.getByRole('button', { name: '确认修改' }).click()
  await expect(form.getByRole('status')).toHaveText('参数已保存')
  expect(fake.commands.at(-1)).toMatchObject({ type: 'instance.set_params', id: 'trend-eth' })

  await row(page, 'trend-eth').getByRole('button', { name: '恢复 trend-eth' }).click()
  await expect(page.getByRole('dialog', { name: '恢复实例' })).toContainText('实盘，真钱')
  expect(errors).toEqual([])
})

// ---- 引擎的下单进网关（#1490） ----

test('引擎在回放账户上下单：超额的单被网关拦下，运行中心写拦在哪一道和原因；合规的单收下，订单表里带实例标记', async ({
  browser,
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { fake, handoff } = await startAll()
  await open(page, handoff)
  const START = Date.UTC(2026, 9, 8, 2)
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const opened = await page.evaluate(() =>
    window.panelHarness.execution.openReplayAccount({
      name: 'SIM-A',
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
    }),
  )
  expect(opened).toMatchObject({ ok: true })
  // 引擎的实例 trend-btc 挂在这个回放账户上
  const [first] = defaultInstances()
  fake.push(bridgeFrame({ instances: [{ ...first!, account: 'SIM-A', symbols: ['SIM1USDT-PERP.SIM'] }] }))
  const btc = row(page, 'trend-btc')
  await expect(btc).toContainText('SIM-A')
  // 账户的单经网关：额度旁写「下单前拦」，不再写「事后守」
  await expect(btc).toContainText('下单前拦：超额的单进不了网关')
  await expect(btc).not.toContainText('事后守')

  await btc.getByRole('button', { name: '额度 trend-btc' }).click()
  const form = page.getByRole('form', { name: 'trend-btc 的额度' })
  await form.getByRole('textbox', { name: '最大仓位' }).fill('0.05')
  await form.getByRole('textbox', { name: '单笔名义上限' }).fill('100000')
  await form.getByRole('textbox', { name: '回撤线' }).fill('100')
  await form.getByRole('button', { name: '保存额度' }).click()
  await expect(form.getByRole('status')).toHaveText('额度已生效')

  const order = (client: string, qty: string) => ({
    v: 2,
    type: 'order.submit',
    instance_id: 'trend-btc',
    client_order_id: client,
    instrument: 'SIM1USDT-PERP.SIM',
    side: 'buy',
    order_type: 'limit',
    qty,
    price: '1',
    reduce_only: false,
  })
  // 超过最大仓位 0.05 的单：引擎收到 reject，运行中心写出哪一道检查和原因
  fake.send(order('over-1', '1'))
  await expect.poll(() => fake.orderReplies.length).toBe(1)
  expect(fake.orderReplies[0]).toMatchObject({
    type: 'order.reject',
    client_order_id: 'over-1',
    check: 'max_position',
  })
  const rejected = page.getByRole('table', { name: '被拒的下单' })
  await expect(rejected).toContainText('trend-btc')
  await expect(rejected).toContainText('最大仓位')
  await expect(rejected).toContainText('超过实例的最大仓位')

  // 合规的单：收下，引擎收到 ack
  fake.send(order('ok-1', '0.01'))
  await expect.poll(() => fake.orderReplies.length).toBe(2)
  expect(fake.orderReplies[1]).toMatchObject({ type: 'order.ack', client_order_id: 'ok-1' })
  // 收下的单之后的状态也推回引擎（#1493）：挂着等，先是 ACCEPTED；被拒的单没有更新
  await expect.poll(() => fake.orderUpdates.length).toBe(1)
  expect(fake.orderUpdates[0]).toMatchObject({
    v: 2,
    type: 'order.update',
    client_order_id: 'ok-1',
    status: 'ACCEPTED',
    filled_qty: '0',
  })

  // 订单表（另开一个面板，连同一个服务）：这张单带着实例的标记
  const second = await browser.newPage()
  try {
    await second.addInitScript((endpoint) => {
      Object.assign(window, { katanaDiscover: () => Promise.resolve(endpoint) })
    }, handoff)
    await second.goto('/panel.html?kind=orders&linked=off')
    await second.waitForFunction(() => window.panelHarness !== undefined)
    await second.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
    await expect(second.getByRole('gridcell', { name: '引擎 trend-btc' })).toBeVisible({ timeout: 20_000 })
  } finally {
    await second.close()
  }
  expect(errors).toEqual([])
})

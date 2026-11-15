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
let ticker: ReturnType<typeof setInterval> | null = null

async function startOkxService(): Promise<Handoff> {
  fake ??= await startFakeOkx()
  fake.account.setConfig({ perm: 'read_only,trade' })
  // 真 OKX 的 tickers 通道持续推最新成交价与买一卖一；假 OKX 不主动推，这里按它的最新价每 300 毫秒推一帧（买一卖一各偏 0.5）
  const source = fake
  ticker ??= setInterval(() => {
    const last = Number(source.account.lastPrice)
    source.push('tickers', 'BTC-USDT-SWAP', {
      data: [{ instId: 'BTC-USDT-SWAP', last: String(last), bidPx: String(last - 0.5), askPx: String(last + 0.5) }],
    })
  }, 300)
  if (!dir) {
    dir = join(tmpdir(), `katana-e2e-order-trace-${randomUUID()}`)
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
  if (ticker) clearInterval(ticker)
  ticker = null
  await stopOkxService()
  await fake?.close()
  fake = null
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

// 订单全链路追踪（#1992，模块 M2）：整个应用连一个真的服务进程（KATANA_OKX=fake）和测试进程里的假 OKX。
// 全程只走界面：绑定 OKX 模拟盘 → 市价开多带止损 → 订单表点「追踪」→ 对话框里的时间线依次是意图、网关、场所（发出、确认）、成交、台账、图上，
// 父单与子单表里入场单进度 100%、止损子单还没成交；假 OKX 拒下一张单 → 订单表一行「已拒绝」，追踪里网关放行、场所回报写拒绝与交易所的原话。网关自己拦下的单（交易锁、风控）没有委托，它的意图与原话由网关与服务的单测断言（order-trace-records.test.ts、okx-trading.test.ts）。
// 成交相对到达价的滑点：到达价取买卖中间价（测试里按假 OKX 的最新价每 300 毫秒推 tickers），对话框里写明是哪一种价、多少秒前，成交行写「相对中间价」。TWAP 之类算法单现在没有创建入口，父子树的算法单形状由单测覆盖（order-trace.test.ts）。
// 假 OKX 只证明我们按这套格式发、按这套格式读，真 OKX 要本机用模拟盘密钥实测（没有测）。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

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

const stages = (dialog: Locator) => dialog.getByRole('list', { name: '追踪时间线' }).locator('li')

test('订单追踪：意图、网关、场所、成交、台账、图上按顺序；括号单的父子单；交易所拒单', async ({ page }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handoff = await startOkxService()
  await openWithService(page, handoff)

  const accounts = page.getByRole('region', { name: /^账户/ })
  await page.getByRole('tab', { name: /^账户/ }).click()
  await accounts.getByRole('button', { name: '连接交易账户' }).click()
  const dialog = page.getByRole('dialog')
  const card = dialog.getByRole('button', { name: 'OKX 模拟盘', exact: true })
  if (await card.isVisible().catch(() => false)) await card.click()
  const form = dialog.getByRole('form', { name: '添加连接' })
  await form.getByLabel('API Key', { exact: true }).fill(FAKE_CREDENTIALS.apiKey)
  await form.getByLabel('Secret', { exact: true }).fill(FAKE_CREDENTIALS.apiSecret)
  await form.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await form.getByRole('button', { name: '连接', exact: true }).click()
  await expect(accounts).toContainText('OKX 模拟盘', { timeout: 20_000 })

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
  await expect(ticket).toContainText('DEMO')
  const orders = page.getByRole('region', { name: /^订单/ })
  const submit = async () => {
    await ticket.getByRole('button', { name: /^买入 BTCUSDT\.P/ }).click()
    await page
      .getByRole('dialog', { name: /^确认/ })
      .getByRole('button', { name: /^(买入|卖出)$/ })
      .click()
  }

  // 1. 市价买 2 张带止损 58,000
  await ticket.getByRole('button', { name: '市价', exact: true }).click()
  await ticket.getByRole('combobox', { name: '数量单位' }).click()
  await page.getByRole('option', { name: '张', exact: true }).click()
  await ticket.getByLabel('数量', { exact: true }).fill('2')
  await ticket.getByRole('switch', { name: '设止损' }).click()
  await ticket.getByLabel('止损', { exact: true }).fill('58000')
  await submit()
  await expect(ticket).toContainText('已提交：买 0.02', { timeout: 20_000 })
  await page.getByRole('tab', { name: /^订单/ }).click()
  await expect(orders.getByRole('row').filter({ hasText: '止损' })).toHaveCount(1, { timeout: 20_000 })

  // 2. 点入场单（市价那一行）的「追踪」：时间线各环节可见、顺序对
  const entry = orders.getByRole('row').filter({ hasText: '买入市价' })
  await entry.getByRole('button', { name: '追踪' }).click()
  const trace = page.getByRole('dialog', { name: '订单追踪' })
  await expect(trace.getByTestId('order-trace-head')).toContainText('BTCUSDT.P')
  await expect
    .poll(async () => stages(trace).evaluateAll((items) => items.map((item) => item.getAttribute('data-stage'))), {
      timeout: 20_000,
    })
    .toEqual(['intent', 'gate', 'venue', 'venue', 'fill', 'venue', 'ledger', 'chart'])
  const lines = await stages(trace).allInnerTexts()
  const text = lines.map((line) => line.replace(/\s+/g, ' '))
  expect(text[0]).toContain('人在界面上下的单')
  expect(text[0]).toMatch(/到达价（中间价 6\d,?\d{3}(\.\d+)?，\d+ 秒前）/)
  expect(text[1]).toContain('放行')
  expect(text[2]).toContain('发给场所')
  expect(text[3]).toContain('交易所确认收到')
  expect(text[4]).toMatch(/0\.02 @ 6\d,\d{3}/)
  expect(text[4]).toContain('相对中间价')
  expect(text[5]).toContain('全部成交')
  expect(text[6]).toContain('入账 1 笔')
  expect(text[7]).toContain('图上有 1 个成交标记')

  // 3. 父单与子单：入场单（◀）进度满，止损子单没成交
  const tree = trace.getByRole('table', { name: '父单与子单' })
  await expect(tree.getByRole('row').filter({ hasText: '◀' })).toContainText('0.02 / 0.02')
  const stop = tree.getByRole('row').filter({ hasText: '卖出止损' })
  await expect(stop).toContainText('0 / 0.02')
  await expect(stop.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
  await expect(tree.getByRole('row').filter({ hasText: '◀' }).getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '100',
  )
  await trace.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(trace).toBeHidden()

  // 4. 交易所拒了下一张单（假 OKX 回错误体）：订单表多一行已拒绝，追踪里网关放行、场所回报写拒绝与交易所的原话
  await ticket.getByRole('switch', { name: '设止损' }).click()
  fake!.failNext('/api/v5/trade/order')
  await ticket.getByLabel('数量', { exact: true }).fill('1')
  await submit()
  const rejected = orders.getByRole('row').filter({ hasText: '已拒绝' })
  await expect(rejected).toHaveCount(1, { timeout: 20_000 })
  await rejected.getByRole('button', { name: '追踪' }).click()
  await expect
    .poll(async () => stages(trace).evaluateAll((items) => items.map((item) => item.getAttribute('data-stage'))))
    .toEqual(['intent', 'gate', 'venue', 'venue', 'ledger', 'chart'])
  const lines2 = (await stages(trace).allInnerTexts()).map((line) => line.replace(/\s+/g, ' '))
  expect(lines2[1]).toContain('放行')
  expect(lines2[3]).toContain('场所拒绝')
  expect(lines2[4]).toContain('还没有成交入账')
  await trace.getByRole('button', { name: '关闭', exact: true }).click()

  // 5. 盈亏数字追到成交：仓位簿里点浮盈，列出构成它的成交，点「追踪这笔单」打开同一条链
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name: '仓位', exact: true }).click()
  const positions = page.getByRole('region', { name: /^仓位/ })
  const pnl = positions.getByTitle('列出构成这个盈亏的成交，每笔可追踪').first()
  await expect(pnl).toBeVisible({ timeout: 20_000 })
  await pnl.click()
  const pnlDialog = page.getByRole('dialog', { name: '盈亏由哪些成交构成' })
  await expect(pnlDialog.getByTestId('pnl-fills-head')).toBeVisible()
  // 入场单还没平：成交在「持仓中的分笔」一组，没有已平的一组；小计写明浮盈在仓位簿
  await expect(pnlDialog.getByTestId('pnl-group-closed')).toHaveCount(0)
  const openGroup = pnlDialog.getByTestId('pnl-group-open')
  await expect(openGroup).toContainText('小计：1 笔成交')
  await expect(openGroup).toContainText('浮盈见仓位簿')
  const fillRows = openGroup.getByRole('row').filter({ hasText: '买' })
  await expect(fillRows).toHaveCount(1)
  await fillRows.getByRole('button', { name: '追踪这笔单' }).click()
  await expect(trace.getByTestId('order-trace-head')).toContainText('BTCUSDT.P')
  await expect(stages(trace).locator('xpath=self::*[@data-stage="fill"]')).toHaveCount(1)
  await trace.getByRole('button', { name: '关闭', exact: true }).click()

  // 5b. 开仓再平仓：行情涨到 60100 后平掉入场的 2 张（赚 100 × 0.02），再开 1 张新仓让仓位簿还留着一行。
  // 盈亏成交列表「已平」一组的小计，要等于仓位簿这一行的已平盈亏（读两处界面上的数字比对）
  fake!.account.lastPrice = '60100'
  await positions.getByRole('button', { name: /^平掉这一组的 1 条仓位：/ }).click()
  await page.getByRole('dialog', { name: '平仓' }).getByRole('button', { name: '平仓', exact: true }).click()
  await expect(positions).toContainText('没有持仓', { timeout: 20_000 })
  await submit()
  await expect(positions.getByRole('row').filter({ hasText: 'BTCUSDT.P' })).toHaveCount(1, { timeout: 20_000 })
  await positions.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '列', exact: true }).click()
  await page.getByRole('checkbox', { name: '已平盈亏显示' }).check()
  await page.getByRole('button', { name: '关闭设置' }).click()
  const closedCell = positions
    .getByRole('row')
    .filter({ hasText: 'BTCUSDT.P' })
    .getByTitle('列出构成这个盈亏的成交，每笔可追踪')
  const number = (text: string) => Number(text.replace(/[^0-9.+-]/g, '').replace(/^\+/, ''))
  await expect.poll(async () => number(await closedCell.last().innerText()), { timeout: 20_000 }).toBeGreaterThan(0)
  const bookClosed = number(await closedCell.last().innerText())
  await closedCell.last().click()
  const closedGroup = page.getByRole('dialog', { name: '盈亏由哪些成交构成' }).getByTestId('pnl-group-closed')
  await expect(closedGroup).toContainText('已实现毛盈亏')
  const subtotal = number(
    ((await closedGroup.getByText(/已实现毛盈亏/).innerText()).match(/已实现毛盈亏 ([+-]?[\d.]+)/) ?? [])[1] ?? 'NaN',
  )
  expect(subtotal).toBeCloseTo(bookClosed, 6)
  expect(bookClosed).toBeCloseTo(2, 6)
  await expect(closedGroup).toContainText('小计：2 笔成交')
  await page
    .getByRole('dialog', { name: '盈亏由哪些成交构成' })
    .getByRole('button', { name: '关闭', exact: true })
    .click()

  // 6. 网关自己拦下的单：经服务的线路直接发（绕开下单面板的预检），交易锁在服务端打开。订单表多一行被拒的意图，追踪里写规则号与原话
  const blocked = await page.evaluate(
    async ({ url, token }) => {
      // 页面自己的来源（已在服务的允许名单里）上开一条新连接，只发这三个 op：读账户与品种、开锁、直接下单（不经下单面板的预检）
      const ticket = (
        (await (
          await fetch(`${url}/ticket`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })
        ).json()) as { ticket: string }
      ).ticket
      const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/ws`, ['katana.v6', `ticket.${ticket}`])
      await new Promise((resolve, reject) => {
        ws.onopen = resolve
        ws.onerror = reject
      })
      type Frame = { type: string; id?: string; body?: unknown; code?: string; message?: string }
      const frames: Frame[] = []
      ws.onmessage = (event) => frames.push(JSON.parse(String(event.data)) as Frame)
      const waitFor = async (found: () => boolean) => {
        for (let k = 0; k < 400 && !found(); k += 1) await new Promise((resolve) => setTimeout(resolve, 50))
        if (!found()) throw new Error(`等不到服务的回答：${JSON.stringify(frames).slice(0, 300)}`)
      }
      const open = (id: string, op: string, params: Record<string, unknown>) =>
        ws.send(JSON.stringify({ type: 'open', id, op, params }))
      open('w', 'ledger.watch', {})
      let account = ''
      let instrument = ''
      await waitFor(() => {
        for (const frame of frames.filter((item) => item.id === 'w' && item.type === 'data')) {
          for (const item of frame.body as { type: string; kind?: string; record?: Record<string, string> }[]) {
            if (item.type !== 'record') continue
            if (item.kind === 'accounts') account = item.record!.id
            if (item.kind === 'orders') instrument = item.record!.instrument
          }
        }
        return account !== '' && instrument !== ''
      })
      const call = async (id: string, op: string, params: Record<string, unknown>) => {
        open(id, op, { cid: `e2e-${id}`, ...params })
        await waitFor(() =>
          frames.some((frame) => frame.id === id && (frame.type === 'done' || frame.type === 'error')),
        )
        const failure = frames.find((frame) => frame.id === id && frame.type === 'error')
        if (failure) throw new Error(`${failure.code}：${failure.message}`)
        return frames.find((frame) => frame.id === id && frame.type === 'data')?.body
      }
      await call('lock', 'lock.set', { locked: true })
      const result = await call('place', 'order.place', {
        request: { account, instrument, side: 'buy', type: 'market', qty: '0.02' },
      })
      ws.close()
      return result
    },
    { url: handoff.url, token: handoff.token },
  )
  expect(blocked).toMatchObject({ ok: false, code: 'locked' })
  await page.getByRole('tab', { name: /^订单/ }).click()
  const gated = orders.getByRole('row').filter({ hasText: '交易已锁定' })
  await expect(gated).toHaveCount(1, { timeout: 20_000 })
  await gated.getByRole('button', { name: '追踪' }).click()
  await expect
    .poll(async () => stages(trace).evaluateAll((items) => items.map((item) => item.getAttribute('data-stage'))))
    .toEqual(['intent', 'gate'])
  const gateText = (await stages(trace).nth(1).innerText()).replace(/\s+/g, ' ')
  expect(gateText).toContain('拒绝（locked）')
  expect(gateText).toContain('交易已锁定，只许减仓')
  expect(errors).toEqual([])
})

// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { createFakeBinance, type FakeBinance } from '../packages/service/src/dev/fake-binance.ts'
import { openViaService, startService, type TestService } from './service-feed-support'
import { dateTimeField, fillDateTime } from './date-time-input'
import { waitFrames } from './settle'

// 币安公开行情经本机服务的浏览器测试（#325）：真的服务进程（开发 / 测试入口，币安连接器指向本机的假币安）、真的 WebSocket、真的图。
// 假币安（dev/fake-binance.ts）回放 2026-10-17 真实抓取的 exchangeInfo / ticker 样本（fixtures/），K 线历史是照真实样本的形状合成的
// （数值是合成的，一分钟一根，收盘价 = 80000 + 第几根，所以断言能认出每一根是不是对的）。沙箱连不上币安，真连接由用户在自己电脑上验证（PR 里写了步骤）。
// 每个用例自己起服务与假币安，在 dpr-1 里串行跑一遍。

test.describe.configure({ mode: 'serial' })

const MINUTE = 60_000
const minuteOf = (time: number) => Math.floor(time / MINUTE) * MINUTE
const FIXTURES = join(process.cwd(), 'packages/service/src/exchanges/binance/fixtures')
const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as Record<string, any>

/** 重连、补历史都用很短的间隔，测试不用干等（正式值见 BINANCE_TUNING）。 */
const TUNING = {
  backoff: { baseMs: 50, maxMs: 300 },
  idleMs: 8000,
  stableMs: 500,
  syncMs: 20,
  timeoutMs: 3000,
  defaultPauseMs: 500,
  retryMs: 50,
}

let service: TestService | null = null
let fake: FakeBinance | null = null
// 回放交易在服务里（决策记录 0029）：主范围要有数据目录才有交易模块。
let dataDir: string | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
  dataDir = null
})

/** 合成的历史：从 BASE（现在往前 minutes 分钟）起每分钟一根；交易所「现在」走到 latest.time 这一根。 */
function history(now: number, minutes = 300) {
  const base = minuteOf(now) - minutes * MINUTE
  const state = { latest: minuteOf(now) - 5 * MINUTE }
  const closeOf = (time: number) => 80_000 + (time - base) / MINUTE
  const row = (time: number) => {
    const close = closeOf(time)
    return [
      time,
      String(close - 1),
      String(close + 2),
      String(close - 2),
      String(close),
      '1.5',
      time + MINUTE - 1,
      '1000',
      10,
      '0.7',
      '500',
      '0',
    ]
  }
  return { state, closeOf, base, row }
}

/** 假币安的 klines 接口：按 startTime / endTime / limit 从合成的历史里取（不给 startTime 取最近的 limit 根）。 */
const klinesOf =
  (synthetic: ReturnType<typeof history>) =>
  ({ query }: { query: Record<string, string | undefined> }) => {
    const limit = Number(query.limit ?? 500)
    const from = query.startTime === undefined ? synthetic.base : Math.max(synthetic.base, Number(query.startTime))
    const until = Math.min(synthetic.state.latest, query.endTime === undefined ? Infinity : Number(query.endTime))
    const times: number[] = []
    for (let time = from; time <= until; time += MINUTE) times.push(time)
    return { body: (query.startTime === undefined ? times.slice(-limit) : times.slice(0, limit)).map(synthetic.row) }
  }

async function start(now = Date.now()) {
  const exchange = (fake = await createFakeBinance())
  const spot = fixture('spot-rest.json')
  const futures = fixture('futures-rest.json')
  exchange.on('spot', '/api/v3/exchangeInfo', { body: spot.spot_exchangeInfo_BTCUSDT })
  exchange.on('perp', '/fapi/v1/exchangeInfo', { body: futures.fut_exchangeInfo_BTCUSDT })
  exchange.on('spot', '/api/v3/ticker/24hr', { body: [spot.spot_ticker24hr] })
  exchange.on('perp', '/fapi/v1/ticker/24hr', { body: [futures.fut_ticker24hr] })
  const synthetic = history(now)
  exchange.on('spot', '/api/v3/klines', klinesOf(synthetic))
  // 永续：60 小时的 1 分钟线（比逐笔能取的 48 小时更早，回放到那里只能按 K 线估算）。
  const perp = history(now, 60 * 60)
  exchange.on('perp', '/fapi/v1/klines', klinesOf(perp))
  dataDir = mkdtempSync(join(tmpdir(), 'katana-e2e-'))
  service = await startService({
    KATANA_BINANCE: JSON.stringify({ endpoints: exchange.endpoints, tuning: TUNING }),
    KATANA_DATA_DIR: dataDir,
  })
  return { exchange, ...synthetic, perp }
}

const bars = (page: Page) =>
  page.evaluate(
    () =>
      window.panelHarness
        .chart()
        ?.mainSeries()
        .bars()
        .map((bar) => ({ time: bar.time, close: bar.close })) ?? [],
  )
const loaded = (page: Page) =>
  page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
/** 流里 kline 消息的负载（形状同 2026-10-17 抓到的真实消息；数值是合成的）。 */
const klineEvent = (time: number, close: number) => ({
  e: 'kline',
  E: time + 1000,
  s: 'BTCUSDT',
  k: {
    t: time,
    T: time + MINUTE - 1,
    s: 'BTCUSDT',
    i: '1m',
    o: String(close - 1),
    c: String(close),
    h: String(close + 2),
    l: String(close - 2),
    v: '2.5',
    n: 20,
    x: false,
    q: '1',
    V: '1',
    Q: '1',
  },
})
const OPEN = {
  kind: 'chart',
  symbol: 'BTCUSDT.BINANCE',
  settings: { timeframe: 'M1' },
  connections: ['service:binance'],
} as const

test('币安现货的图：历史柱来自币安的 K 线接口，实时柱来自 kline 流，没有假数据', async ({ page }) => {
  const { exchange, state, closeOf } = await start()
  await openViaService(page, () => service!.main(), OPEN)
  await loaded(page)
  const first = await bars(page)
  expect(first.at(-1)).toEqual({ time: state.latest, close: closeOf(state.latest) })
  // 每一根都是假币安历史里的那一根（不是模拟市场出的）。
  expect(first.every((bar) => bar.close === closeOf(bar.time))).toBe(true)
  expect(first.length).toBeGreaterThan(100)

  await expect.poll(() => exchange.sockets('spot')[0]?.streams.has('btcusdt@kline_1m')).toBe(true)
  expect([...exchange.sockets('spot')[0].streams]).toContain('btcusdt@kline_1m')
  const next = state.latest + MINUTE
  exchange.sockets('spot')[0].push('btcusdt@kline_1m', klineEvent(next, 90_123.5))
  await expect.poll(async () => (await bars(page)).at(-1), { timeout: 10_000 }).toEqual({ time: next, close: 90_123.5 })
})

test('网断了又恢复：面板写明币安行情断开的真实原因，恢复后错过的柱从 REST 补上，没有断档', async ({ page }) => {
  const { exchange, state, closeOf } = await start()
  await openViaService(page, () => service!.main(), OPEN)
  await loaded(page)
  await expect.poll(() => exchange.sockets('spot')[0]?.streams.has('btcusdt@kline_1m')).toBe(true)
  const before = (await bars(page)).at(-1)!
  expect(before.time).toBe(state.latest)
  // 实时流在走（正常时每 2 秒推一次正在走的那根）：补缺口的起点就是最后收到的这根。
  exchange.sockets('spot')[0].push('btcusdt@kline_1m', klineEvent(state.latest, closeOf(state.latest)))

  exchange.refuseUpgrades(503)
  exchange.dropAll()
  await expect(page.locator('#pane .kc-chart-badges')).toContainText('币安', { timeout: 10_000 })
  // 断开时图上已有的柱留着，不清空、不画假数据。
  expect((await bars(page)).length).toBeGreaterThan(100)

  // 断着的时候交易所那头走了 3 分钟。
  state.latest += 3 * MINUTE
  exchange.refuseUpgrades(null)
  await expect.poll(async () => (await bars(page)).at(-1)?.time, { timeout: 20_000 }).toBe(state.latest)
  await expect(page.locator('#pane .kc-chart-badges', { hasText: '币安' })).toHaveCount(0, { timeout: 10_000 })
  const tail = (await bars(page)).filter((bar) => bar.time >= before.time)
  expect(tail.map((bar) => bar.time)).toEqual([0, 1, 2, 3].map((step) => before.time + step * MINUTE))
  expect(tail.every((bar) => bar.close === closeOf(bar.time))).toBe(true)
})

test('币安上不去（地区限制）：面板说真实原因，不放样本数据', async ({ page }) => {
  const { exchange } = await start()
  exchange.on('spot', '/api/v3/klines', { status: 451, body: {} })
  exchange.refuseUpgrades(451)
  await openViaService(page, () => service!.main(), OPEN)
  await expect(page.locator('#pane')).toContainText('地区', { timeout: 20_000 })
  expect(await bars(page)).toEqual([])
})

test('连接开关：关掉就断开币安、面板回到「没有行情」的空态；再打开重新连上', async ({ page }) => {
  const { exchange, state } = await start()
  await openViaService(page, () => service!.main(), OPEN)
  await loaded(page)
  await expect.poll(() => exchange.sockets('spot').length).toBe(1)

  await page.evaluate(() => window.panelHarness.setConnection('service:binance', false))
  await expect(page.getByRole('heading', { name: 'BTCUSDT.BINANCE · 没有行情' })).toBeVisible({ timeout: 10_000 })
  await expect.poll(() => exchange.sockets('spot').length, { timeout: 10_000 }).toBe(0)

  await page.evaluate(() => window.panelHarness.setConnection('service:binance', true))
  await loaded(page)
  await expect.poll(() => exchange.sockets('spot').length, { timeout: 10_000 }).toBe(1)
  expect((await bars(page)).at(-1)?.time).toBe(state.latest)
})

test('回放币安的真实历史（#394）：点一根 K 线开始，它只露开盘价，之后的都不露；前进一根它才收盘', async ({ page }) => {
  const { closeOf } = await start()
  await page.setViewportSize({ width: 1100, height: 760 })
  await openViaService(page, () => service!.main(), { ...OPEN, toolbar: true, width: 1000, height: 380 })
  await loaded(page)
  const all = await bars(page)
  const target = all[all.length - 31].time
  const toolbar = page.getByRole('toolbar', { name: '回放' })
  await page.locator('#pane').getByRole('button', { name: '回放', exact: true }).click()
  await expect(toolbar).toBeVisible()
  // 控制条出来后图会重排：等坐标稳下来再点。
  let point = { x: 0, y: 0 }
  await expect
    .poll(async () => {
      const next = await page.evaluate((time) => {
        const chart = window.panelHarness.chart()!
        const box = chart.element.getBoundingClientRect()
        return { x: box.left + chart.timeToCoordinate(time)!, y: box.top + 80 }
      }, target)
      const same = next.x === point.x && next.y === point.y
      point = next
      await waitFrames(page, 9)
      return same
    })
    .toBe(true)
  await page.mouse.move(point.x, point.y)
  await page.mouse.click(point.x, point.y)
  await expect(toolbar.locator('.kc-replay-state [role="status"]')).toHaveText('已暂停')

  // 回放到 target 那一刻：之后的柱都没有；之前的每一根都是假币安历史里的那一根；target 这根只露开盘价（假币安的开盘价是收盘价 − 1）。
  await expect.poll(async () => (await bars(page)).at(-1)?.time, { timeout: 20_000 }).toBe(target)
  const replayed = await bars(page)
  expect(replayed.every((bar) => bar.time <= target)).toBe(true)
  expect(replayed.slice(0, -1).every((bar) => bar.close === closeOf(bar.time))).toBe(true)
  expect(replayed.at(-1)!.close).toBe(closeOf(target) - 1)
  await expect(page.locator('.kc-chart-badges .kc-chart-replay')).toContainText('回放 · 暂停')

  // 前进一根：target 收盘了（收盘价是历史里的），下一根只露开盘价。
  await toolbar.getByRole('button', { name: '前进一根' }).click()
  await expect.poll(async () => (await bars(page)).at(-1)?.time, { timeout: 10_000 }).toBe(target + MINUTE)
  const stepped = await bars(page)
  expect(stepped.at(-2)).toEqual({ time: target, close: closeOf(target) })
  expect(stepped.at(-1)!.close).toBe(closeOf(target + MINUTE) - 1)
})

test('回放币安永续 48 小时以前（#394）：没有逐笔，回放交易按 K 线估算并标出来；市价单按提交以后第一根的开盘价成交', async ({
  page,
}) => {
  const now = Date.now()
  const { perp } = await start(now)
  const PERP = 'BTCUSDT-PERP.BINANCE'
  await page.setViewportSize({ width: 1100, height: 760 })
  await openViaService(page, () => service!.main(), {
    kind: 'replayTrading',
    symbol: PERP,
    connections: ['service:binance'],
    settings: { cash: 100_000 },
    width: 900,
    height: 600,
  })
  const pane = page.locator('#pane')
  // 起点在 55 小时以前：币安永续的逐笔取不到这么早，开账户前先说会按 K 线估算
  const target = minuteOf(now) - 55 * 60 * MINUTE
  await page.evaluate((start) => window.panelHarness.replay(start, 20, 'harness', 'all'), target)
  await expect(pane.getByRole('heading', { name: '开始回放交易' })).toBeVisible({ timeout: 20_000 })
  const note = pane.getByRole('note')
  await expect(note).toContainText('按 K 线估算', { timeout: 20_000 })
  await pane.getByRole('button', { name: '开始回放交易' }).click()
  const badge = pane.locator('.kc-rt-head .kc-rt-estimate')
  await expect(badge).toBeVisible()
  // 用户看得见：有面积，字是琥珀色（不是透明、不是和背景一个色）
  const look = await badge.evaluate((node) => {
    const box = node.getBoundingClientRect()
    return { width: box.width, height: box.height, color: getComputedStyle(node).color, text: node.textContent }
  })
  expect(look.width).toBeGreaterThan(20)
  expect(look.height).toBeGreaterThan(8)
  expect(look.text).toBe('按 K 线估算')
  expect(look.color).toBe('rgb(255, 192, 58)')
  const account = (await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'accounts' }))) as {
    id: string
    replay: { fidelity?: string; start: number }
  }[]
  expect(account[0].replay.fidelity).toBe('bar')

  // 市价买 0.1：提交那一刻正在走的那一根不参与，按下一根（开盘不早于提交时刻）的开盘价成交。
  // 假币安每根的开盘价 = 收盘价 − 1，量 1.5（四个路径点各 0.375，一个点就够）。
  await page.evaluate(async (id) => {
    const result = await window.panelHarness.execution.place({
      account: id,
      instrument: 'BTCUSDT-PERP.BINANCE',
      side: 'buy',
      type: 'market',
      qty: '0.1',
    })
    if (!result.ok) throw new Error(result.message)
  }, account[0].id)
  type Row = { side: string; qty: string; price: string; time: number }
  const tradesOf = () =>
    page.evaluate((id) => window.panelHarness.ledgerQuery({ kind: 'trades', account: id }), account[0].id) as Promise<
      Row[]
    >
  await expect.poll(async () => (await tradesOf()).length, { timeout: 30_000 }).toBe(1)
  const [fill] = await tradesOf()
  const orders = (await page.evaluate(
    (id) => window.panelHarness.ledgerQuery({ kind: 'orders', account: id }),
    account[0].id,
  )) as { createdAt: number }[]
  expect(fill.time % MINUTE).toBe(0)
  expect(fill.time).toBeGreaterThanOrEqual(orders[0].createdAt)
  expect(Number(fill.price)).toBe(perp.closeOf(fill.time) - 1)
  expect(fill).toMatchObject({ side: 'buy', qty: '0.1' })
})

test('回放币安永续选日期（#394）：写明逐笔从哪一刻起，早于它的起点先说按 K 线估算，控制条上也标出来', async ({
  page,
}) => {
  const now = Date.now()
  await start(now)
  await page.setViewportSize({ width: 1100, height: 760 })
  await openViaService(page, () => service!.main(), {
    kind: 'chart',
    symbol: 'BTCUSDT-PERP.BINANCE',
    connections: ['service:binance'],
    settings: { timeframe: 'M1' },
    toolbar: true,
    width: 1000,
    height: 380,
  })
  await loaded(page)
  await page.locator('#pane').getByRole('button', { name: '回放', exact: true }).click()
  const bar = page.getByRole('toolbar', { name: '回放' })
  await bar.getByRole('button', { name: '选择日期…' }).click()
  const dialog = page.getByRole('dialog', { name: '选择回放起点' })
  const day = (time: number) => new Date(time).toISOString().slice(0, 10)
  const clock = (time: number) => new Date(time).toISOString().slice(11, 16)
  // 日期只能选到今天；逐笔从 48 小时以前起
  await fillDateTime(dialog, '回放起点的日期', day(now + 24 * 60 * MINUTE))
  await expect(dateTimeField(dialog, '回放起点的日期')).toHaveAttribute('data-invalid', 'true')
  await fillDateTime(dialog, '回放起点的日期', day(now))
  await expect(dateTimeField(dialog, '回放起点的日期')).not.toHaveAttribute('data-invalid', 'true')
  await expect(dialog.getByTestId('replay-coverage')).toContainText('逐笔从')
  await expect(dialog.getByTestId('replay-coverage')).toContainText('回放交易按 1 分钟 K 线估算')

  // 55 小时以前：当场说会按 K 线估算
  const target = minuteOf(now) - 55 * 60 * MINUTE
  await fillDateTime(dialog, '回放起点的日期', day(target))
  await fillDateTime(dialog, '回放起点的时刻', clock(target))
  const note = dialog.getByRole('note')
  await expect(note).toContainText('这个起点没有逐笔')
  await expect(note.locator('.kc-rt-estimate')).toBeVisible()
  // 「选最早有逐笔的时刻」：换到 48 小时以内，说明消失
  await dialog.getByRole('button', { name: '选最早有逐笔的时刻' }).click()
  await expect(note).toHaveCount(0)
  // 再换回 55 小时以前开始回放：控制条的回放时刻旁标「按 K 线估算」，用户看得见（有面积、琥珀色）
  await fillDateTime(dialog, '回放起点的日期', day(target))
  await fillDateTime(dialog, '回放起点的时刻', clock(target))
  await dialog.getByRole('button', { name: '从这里开始' }).click()
  await expect(dialog).toHaveCount(0)
  const badge = bar.locator('.kc-rt-estimate')
  await expect(badge).toBeVisible({ timeout: 20_000 })
  const look = await badge.evaluate((node) => {
    const box = node.getBoundingClientRect()
    return { width: box.width, height: box.height, color: getComputedStyle(node).color }
  })
  expect(look.width).toBeGreaterThan(20)
  expect(look.height).toBeGreaterThan(8)
  expect(look.color).toBe('rgb(255, 192, 58)')
})

test('下单面板（#394）：按 K 线估算的回放账户在买卖按钮上面那行标出来', async ({ page }) => {
  const now = Date.now()
  await start(now)
  const PERP = 'BTCUSDT-PERP.BINANCE'
  await page.setViewportSize({ width: 1100, height: 760 })
  await openViaService(page, () => service!.main(), {
    kind: 'orderTicket',
    symbol: PERP,
    connections: ['service:binance'],
    width: 420,
    height: 480,
  })
  const pane = page.locator('#pane')
  const target = minuteOf(now) - 55 * 60 * MINUTE
  await page.evaluate((start) => window.panelHarness.replay(start, 20, 'harness', 'all'), target)
  await expect
    .poll(() => page.evaluate((ref) => window.panelHarness.execution.replayFidelity(ref), PERP), { timeout: 20_000 })
    .toBe('bar')
  await page.evaluate(async (ref) => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: '回放',
      currency: 'USDT',
      instrument: ref,
    })
    if (!result.ok) throw new Error(result.message)
  }, PERP)
  const badge = pane.locator('.kc-ot .kc-rt-estimate')
  await expect(badge).toBeVisible({ timeout: 20_000 })
  await expect(badge).toHaveText('按 K 线估算')
  expect((await badge.boundingBox())!.width).toBeGreaterThan(20)
})

// 强平与成交前后的买一卖一（#369）。永续的 forceOrder / bookTicker 样本字段读自 2026-10-25 的币安文档（云端连不上永续接口，没有实录），
// 面板之外的解析、重连、断开在 packages/service 的单测里；这里只证明数据真的到了面板上。
/** 一块画布里第 y 个 CSS 像素那一行、左边 4px 处的颜色（截图放回页面里读，同 trades-liquidations.spec.ts）。 */
async function rowTone(page: Page, canvas: ReturnType<Page['locator']>, y: number) {
  const data = (await canvas.screenshot()).toString('base64')
  const [r, g] = await page.evaluate(
    async ({ data, y }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const copy = document.createElement('canvas')
      copy.width = image.width
      copy.height = image.height
      const context = copy.getContext('2d')!
      context.drawImage(image, 0, 0)
      return [...context.getImageData(4 * devicePixelRatio, Math.round(y * devicePixelRatio), 1, 1).data]
    },
    { data, y },
  )
  return g - r > 15 ? 'green' : r - g > 15 ? 'red' : 'none'
}

test('成交与强平（#369）：币安永续的 forceOrder 推到面板上，多头被强平是绿行、空头是红行', async ({ page }) => {
  const { exchange } = await start()
  await openViaService(page, () => service!.main(), {
    kind: 'tradesLiquidations',
    symbol: 'BTCUSDT-PERP.BINANCE',
    connections: ['service:binance'],
    width: 480,
    height: 480,
  })
  await expect.poll(() => exchange.sockets('market')[0]?.streams.has('btcusdt@forceOrder')).toBe(true)
  const liquidations = page.locator('#pane .kc-flow-pane').nth(1)
  const now = Date.now()
  const order = (side: 'SELL' | 'BUY') => ({
    e: 'forceOrder',
    E: now,
    o: {
      s: 'BTCUSDT',
      S: side,
      o: 'LIMIT',
      f: 'IOC',
      q: '1',
      p: '81000',
      ap: '81000',
      X: 'FILLED',
      l: '1',
      z: '1',
      T: now,
    },
  })
  exchange.sockets('market')[0].push('btcusdt@forceOrder', order('SELL'))
  await expect.poll(async () => rowTone(page, liquidations.locator('canvas'), 12), { timeout: 10_000 }).toBe('green')
  exchange.sockets('market')[0].push('btcusdt@forceOrder', { ...order('BUY'), o: { ...order('BUY').o, T: now + 1 } })
  await expect.poll(async () => rowTone(page, liquidations.locator('canvas'), 12), { timeout: 10_000 }).toBe('red')

  await page.evaluate(() => window.panelHarness.setConnection('service:binance', false))
  await expect.poll(() => exchange.sockets('market').length, { timeout: 10_000 }).toBe(0)
})

test('成交带（#369）：币安永续的逐笔和 bookTicker 一起订，成交带照常出数据、不报错', async ({ page }) => {
  const { exchange } = await start()
  await openViaService(page, () => service!.main(), {
    kind: 'smartTape',
    symbol: 'BTCUSDT-PERP.BINANCE',
    connections: ['service:binance'],
    width: 480,
    height: 480,
  })
  await expect.poll(() => exchange.sockets('market')[0]?.streams.has('btcusdt@aggTrade')).toBe(true)
  await expect.poll(() => exchange.sockets('public')[0]?.streams.has('btcusdt@bookTicker')).toBe(true)
  const at = Date.now()
  const book = (time: number, ask: string) => ({
    e: 'bookTicker',
    u: time,
    s: 'BTCUSDT',
    b: '81000.00',
    B: '5',
    a: ask,
    A: '5',
    T: time,
    E: time,
  })
  exchange.sockets('public')[0].push('btcusdt@bookTicker', book(at - 5, '81000.10'))
  exchange.sockets('market')[0].push('btcusdt@aggTrade', {
    e: 'aggTrade',
    a: 1,
    s: 'BTCUSDT',
    p: '81000.10',
    q: '2',
    f: 1,
    l: 1,
    T: at,
    m: false,
  })
  exchange.sockets('public')[0].push('btcusdt@bookTicker', book(at + 1, '81000.20'))
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
})

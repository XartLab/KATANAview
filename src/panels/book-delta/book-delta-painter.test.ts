// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, DepthHistoryRequest, DepthSnapshot, DepthUpdate, Trade } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { textOf, type Text } from '../../i18n/text'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import { CHART_HEIGHT, HEAD_HEIGHT, ROW_HEIGHT, type BookDeltaPalette } from './book-delta-draw'
import { BUCKETS } from './book-delta-model'
import {
  BOOK_DELTA_CENTER,
  FLASH_MS,
  RETRY_MS,
  createBookDeltaPainter,
  type BookDeltaStatus,
  type BookDeltaView,
} from './book-delta-painter'

/** 记下画了哪些字、填了几次路径的假画布。 */
function fakeCanvas() {
  const texts: string[] = []
  const barWidths: number[] = []
  let fills = 0
  const g = {
    fillStyle: '',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform() {},
    clearRect() {
      texts.length = 0
      barWidths.length = 0
      fills = 0
    },
    fillRect(_x: number, _y: number, width: number) {
      if (this.globalAlpha === 0.25) barWidths.push(width)
    },
    fillText(text: string, _x: number, y: number) {
      if (y >= HEAD_HEIGHT || y === HEAD_HEIGHT / 2) texts.push(text)
    },
    measureText(text: string) {
      return { width: text.length * 7 }
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    roundRect() {},
    fill() {
      fills += 1
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, texts, barWidths, fills: () => fills }
}

type Pending = {
  request: DepthHistoryRequest
  resolve: (books: DepthSnapshot[]) => void
  reject: (error: Error) => void
}

function fakeFeed(lastTrade: Trade | null) {
  let depth: ((update: DepthUpdate) => void) | null = null
  let status: ((live: boolean) => void) | null = null
  let trades: ((batch: Trade[]) => void) | null = null
  let stopped = 0
  const requests: Pending[] = []
  const feed = {
    subscribeDepth: (_request: unknown, onDepth: (update: DepthUpdate) => void, onStatus?: (live: boolean) => void) => {
      depth = onDepth
      status = onStatus ?? null
      return () => {
        stopped += 1
      }
    },
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
      trades = onTrades
      return () => {
        stopped += 1
      }
    },
    getTrades: () => Promise.resolve(lastTrade ? [lastTrade] : []),
    getDepthHistory: (request: DepthHistoryRequest) =>
      new Promise<DepthSnapshot[]>((resolve, reject) => {
        requests.push({ request, resolve, reject })
      }),
  } as unknown as Datafeed
  return {
    feed,
    requests,
    depth: (update: DepthUpdate) => depth!(update),
    live: (value: boolean) => status!(value),
    trades: (batch: Trade[]) => trades!(batch),
    stopped: () => stopped,
  }
}

const palette: BookDeltaPalette = {
  text: '#fff',
  price: '#ccc',
  muted: '#888',
  faint: '#444',
  edge: '#555',
  row: '#222',
  head: '#111',
  up: '#0f0',
  down: '#f00',
  contrast: '#000',
}
const view: BookDeltaView = {
  period: '1h',
  units: 'base',
  tick: 1,
  step: 1,
  depth: 50,
  decimals: 0,
  lastDecimals: 1,
  nowLabel: '现在',
  palette,
  font: '12px sans-serif',
}
const NOW = Date.UTC(2026, 9, 8, 3, 7, 30)
const FIRST = Date.UTC(2026, 9, 8, 2, 10)
const STEP = 300_000
const WIDTH = 472

/** 实时整本：买 100 × 3、99 × 1、98 × 1，卖 101 × 2、103 × 1。 */
const book: DepthUpdate = {
  time: NOW,
  snapshot: true,
  bids: [
    { price: 100, amount: 3 },
    { price: 99, amount: 1 },
    { price: 98, amount: 1 },
  ],
  asks: [
    { price: 101, amount: 2 },
    { price: 103, amount: 1 },
  ],
}
/** 时段起点那一本：买 100 × 1、98 × 1，卖 101 × 2、102 × 4。现在比它：102 -4、100 +2、99 +1；103 在它的范围外，不知道。 */
const first: DepthSnapshot = {
  time: FIRST,
  bids: [
    { price: 100, amount: 1 },
    { price: 98, amount: 1 },
  ],
  asks: [
    { price: 101, amount: 2 },
    { price: 102, amount: 4 },
  ],
}
/** 之后各格：买 100 × 2、98 × 1，卖 101 × 2、103 × 1。 */
const later = (i: number): DepthSnapshot => ({
  time: FIRST + i * STEP,
  bids: [
    { price: 100, amount: 2 },
    { price: 98, amount: 1 },
  ],
  asks: [
    { price: 101, amount: 2 },
    { price: 103, amount: 1 },
  ],
})
const history = () => [first, ...Array.from({ length: BUCKETS - 1 }, (_, i) => later(i + 1))]

async function setup({
  liveOnly = false,
  lastTrade = null,
  height = HEAD_HEIGHT + 11 * ROW_HEIGHT,
}: { liveOnly?: boolean; lastTrade?: Trade | null; height?: number } = {}) {
  const { canvas, texts, fills, barWidths } = fakeCanvas()
  const source = fakeFeed(lastTrade)
  const statuses: BookDeltaStatus[] = []
  const env: PainterEnv = {
    canvas,
    feed: source.feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    report: (status) => statuses.push(status as BookDeltaStatus),
    gpu: { draw: () => false, error: () => null },
  }
  // 默认最新价那一条下面 11 行：买一 100 在第 6 行（中间），最上面一行是 105。
  const painter = createBookDeltaPainter(env, { ...view, liveOnly }, { width: WIDTH, height, ratio: 1 })
  source.live(true)
  source.depth(book)
  await Promise.resolve()
  return { painter, source, texts, fills, statuses, barWidths }
}

const flush = async () => {
  for (let i = 0; i < 3; i += 1) await Promise.resolve()
}
const changes = (texts: string[]) => texts.filter((text) => /^[+-]\d/.test(text))
const prices = (texts: string[]) => texts.filter((text) => /^\d+$/.test(text))
/** 点第 n 行（从 0 数，没有展开的直方图时）。 */
const row = (n: number) => ({
  type: 'pointer' as const,
  phase: 'down' as const,
  x: 10,
  y: HEAD_HEIGHT + n * ROW_HEIGHT + 5,
})

describe('订单簿 Delta 的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('只有实时深度时按接收时间起算，不请求历史、不把第一本当新增，断线重置基准', async () => {
    const { painter, source, texts, statuses } = await setup({ liveOnly: true })
    expect(source.requests).toEqual([])
    expect(statuses.at(-1)?.since).toBe(NOW)
    painter.draw()
    expect(changes(texts)).toEqual([])
    source.depth({
      ...book,
      bids: [
        { price: 100, amount: 5 },
        { price: 98, amount: 1 },
      ],
    })
    painter.draw()
    expect(changes(texts)).toEqual(['+2.00', '-1.00'])
    vi.advanceTimersByTime(STEP)
    painter.draw()
    expect(changes(texts)).toEqual(['+2.00', '-1.00'])
    source.live(false)
    source.live(true)
    source.depth(book)
    painter.draw()
    expect(changes(texts)).toEqual([])
    expect(statuses.at(-1)?.since).toBe(NOW + STEP)
    painter.dispose()
  })

  it('共同价位柱宽按 600ms 三次缓出，数值立即切换', async () => {
    const { painter, source, texts, barWidths } = await setup({ liveOnly: true })
    painter.view({ ...view, liveOnly: true, shared: true })
    const change = (amount: number) => {
      source.depth({ ...book, snapshot: false, bids: [{ price: 100, amount }], asks: [{ price: 101, amount: 6 }] })
      painter.draw()
    }
    change(4)
    const full = barWidths[0]
    expect(full).toBeGreaterThan(0)
    expect(barWidths[1]).toBeCloseTo(full / 4)
    change(6)
    expect(changes(texts)).toContain('+3.00')
    expect(barWidths[1]).toBeCloseTo(full / 4)
    vi.advanceTimersByTime(300)
    painter.draw()
    expect(barWidths[1]).toBeCloseTo(full * 0.6875)
    vi.advanceTimersByTime(300)
    painter.draw()
    expect(barWidths[1]).toBeCloseTo(full * 0.75)
    painter.dispose()
  })

  it('共同价位口径区分实时未变、已变与没有可比价位', async () => {
    const { painter, source, texts, statuses } = await setup({ liveOnly: true })
    painter.view({ ...view, liveOnly: true, shared: true })
    painter.draw()
    expect(statuses.at(-1)?.empty).toBe('unchanged')
    source.depth({ ...book, snapshot: false, bids: [{ price: 100, amount: 5 }], asks: [] })
    painter.draw()
    expect(changes(texts)).toEqual(['+2.00'])
    expect(statuses.at(-1)?.empty).toBeUndefined()
    source.depth({ ...book, bids: [{ price: 105, amount: 5 }], asks: [{ price: 106, amount: 1 }] })
    painter.draw()
    expect(statuses.at(-1)?.empty).toBe('no-baseline')
    painter.dispose()
  })

  it('打开时要时段里 12 格格初的那一本，按档宽合并、每侧要 depth 档；要到之后每个价位是现在减第一本', async () => {
    const { painter, source, texts, statuses } = await setup()
    expect(source.requests.map(({ request }) => ({ ...request, signal: null }))).toEqual([
      { symbol: 'X', start: FIRST, end: FIRST + 11 * STEP, step: STEP, group: 1, depth: 50, signal: null },
    ])
    painter.draw()
    expect(changes(texts)).toEqual([])
    source.requests[0].resolve(history())
    await flush()
    painter.draw()
    expect(changes(texts)).toEqual(['-4.00', '+2.00', '+1.00'])
    expect(statuses.map((status) => status.history)).toEqual(['loading', 'loading', 'ready'])
    expect(statuses.at(-1)?.covered).toBe(true)
  })

  it('时段起点那本没铺到现价附近：回报 covered 为 false', async () => {
    const { painter, source, statuses } = await setup()
    // 起点那本只铺在 200 上下（价格当时在那边），现在的买一 100 不在它的范围里。
    const far = (i: number): DepthSnapshot => ({
      time: FIRST + i * STEP,
      bids: [{ price: 199, amount: 1 }],
      asks: [{ price: 201, amount: 1 }],
    })
    source.requests[0].resolve(Array.from({ length: BUCKETS }, (_, i) => far(i)))
    await flush()
    painter.draw()
    expect(statuses.at(-1)?.covered).toBe(false)
  })

  it('数据源在时段起点没有记录：说清从哪一刻起才有，不拿空本去减', async () => {
    const { painter, source, texts, statuses } = await setup()
    const empty = (i: number): DepthSnapshot => ({ time: FIRST + i * STEP, bids: [], asks: [] })
    source.requests[0].resolve([empty(0), empty(1), ...history().slice(2)])
    await flush()
    painter.draw()
    expect(changes(texts)).toEqual([])
    const local = new Date(FIRST + 2 * STEP)
    const at = `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`
    const missing = statuses.at(-1) as { history: string; message: Text }
    expect(missing.history).toBe('missing')
    expect(textOf(missing.message)).toBe(`数据源从 ${at} 起才有订单簿记录，选短一点的时段。`)
  })

  it('历史不全、要不到：回报错误，过一阵再要', async () => {
    const short = await setup()
    short.source.requests[0].resolve([first])
    await flush()
    const incomplete = short.statuses.at(-1) as { history: string; message: Text }
    expect(incomplete.history).toBe('error')
    expect(textOf(incomplete.message)).toBe('订单簿历史不全：要 12 本，回来 1 本。')
    const failed = await setup()
    failed.source.requests[0].reject(new Error('断了'))
    await flush()
    expect(failed.statuses.at(-1)).toMatchObject({ history: 'error', message: '断了' })
    vi.advanceTimersByTime(RETRY_MS)
    expect(failed.source.requests).toHaveLength(2)
    failed.source.requests[1].resolve(history())
    await flush()
    expect(failed.statuses.at(-1)).toMatchObject({ history: 'ready', message: undefined })
  })

  it('过了格界：把那一刻的实时整本记成新的一格、丢掉最早那一格，不重新要；一下过了好几格才重新要', async () => {
    const { painter, source, texts } = await setup()
    source.requests[0].resolve(history())
    await flush()
    vi.advanceTimersByTime(3 * 60_000)
    expect(source.requests).toHaveLength(1)
    painter.draw()
    // 起点换成第二本（买 100 × 2、98 × 1，卖 101 × 2、103 × 1）：100 +1、99 +1。
    expect(changes(texts)).toEqual(['+1.00', '+1.00'])
    // 新的最后一格从记下的那本实时整本算起：100 又从 3 变到 5，最后一格是 +2（拿历史最后一本算会是 +3）。
    source.depth({ time: NOW, snapshot: false, bids: [{ price: 100, amount: 5 }], asks: [] })
    painter.draw()
    painter.input(row(5))
    painter.input({ type: 'pointer', phase: 'move', x: (WIDTH * 11.5) / 12, y: HEAD_HEIGHT + 4 * ROW_HEIGHT + 50 })
    painter.draw()
    expect(texts).toContain('+2.00')
    vi.setSystemTime(NOW + 30 * 60_000)
    vi.advanceTimersByTime(1000)
    expect(source.requests).toHaveLength(2)
    expect(source.requests[1].request.start).toBe(FIRST + 6 * STEP)
  })

  it('过格界时实时订单簿没连着（手上那本是旧的）：重新要，不把旧的记成新的一格', async () => {
    const { source } = await setup()
    source.requests[0].resolve(history())
    await flush()
    source.live(false)
    vi.advanceTimersByTime(3 * 60_000)
    expect(source.requests).toHaveLength(2)
  })

  it('换时段、换档位重新要（上一次作废）；换单位只重画', async () => {
    const { painter, source } = await setup()
    painter.view({ ...view, units: 'usd' })
    expect(source.requests).toHaveLength(1)
    painter.view({ ...view, period: '4h' })
    expect(source.requests).toHaveLength(2)
    expect(source.requests[0].request.signal.aborted).toBe(true)
    expect(source.requests[1].request.step).toBe(1_800_000)
    expect(source.requests[1].request.end - source.requests[1].request.start).toBe(7 * 1_800_000)
    painter.view({ ...view, period: '4h', step: 5 })
    expect(source.requests[2].request.group).toBe(5)
  })

  it('点一行在它下面展开直方图，再点一下收起；滚轮挪行、「回到中间」又跟着买一走', async () => {
    const { painter, source, texts } = await setup()
    source.requests[0].resolve(history())
    await flush()
    painter.draw()
    const centered = prices(texts)
    expect(centered.slice(0, 6)).toEqual(['105', '104', '103', '102', '101', '100'])
    painter.input(row(1))
    painter.draw()
    expect(texts).toContain('现在')
    painter.input(row(1))
    painter.draw()
    expect(texts).not.toContain('现在')
    painter.input({ type: 'wheel', deltaY: 2 * ROW_HEIGHT })
    painter.draw()
    expect(prices(texts)[0]).toBe('103')
    painter.input({ type: 'command', name: BOOK_DELTA_CENTER })
    painter.draw()
    expect(prices(texts)).toEqual(centered)
  })

  it('点开靠底的一行、直方图放不下时往下翻，让直方图整块露出来', async () => {
    const { painter, source, texts } = await setup()
    source.requests[0].resolve(history())
    await flush()
    painter.draw()
    // 最后一行（95）在最底下：直方图 200px，往下翻 9 行。
    painter.input(row(10))
    painter.draw()
    expect(prices(texts)[0]).toBe('96')
    expect(texts).toContain('现在')
  })

  it('展开着一块时点它下面的行：按收起之后的位置算，放得下就不翻', async () => {
    const { painter, texts } = await setup({ height: HEAD_HEIGHT + 2 * ROW_HEIGHT + CHART_HEIGHT + 5 * ROW_HEIGHT })
    painter.draw()
    const top = prices(texts)[0]
    painter.input(row(0))
    painter.draw()
    // 第二行（104）现在在直方图下面；点它，原来那块收起，它回到第二行，下面放得下直方图。
    painter.input({ type: 'pointer', phase: 'down', x: 10, y: HEAD_HEIGHT + ROW_HEIGHT + CHART_HEIGHT + 5 })
    painter.draw()
    expect(prices(texts)[0]).toBe(top)
  })

  it('画布比一行加一块直方图还矮：最多把点的那一行翻到最上面，不翻出画面', async () => {
    const { painter, texts } = await setup({ height: HEAD_HEIGHT + 4 * ROW_HEIGHT })
    painter.draw()
    expect(prices(texts)).toEqual(['102', '101', '100', '99'])
    painter.input(row(1))
    painter.draw()
    expect(prices(texts)[0]).toBe('101')
  })

  it('最新价：打开时拉最近一笔；之后跟着实时成交，涨跌时铺一下颜色，过一会儿去掉', async () => {
    const { painter, source, texts, fills } = await setup({
      lastTrade: { id: 't', time: NOW, price: 100.5, amount: 1, side: 'buy' },
    })
    await flush()
    painter.draw()
    expect(texts).toContain('100.5')
    expect(fills()).toBe(0)
    source.trades([{ id: 'u', time: NOW, price: 100.7, amount: 1, side: 'buy' }])
    painter.draw()
    expect(texts).toContain('100.7')
    expect(fills()).toBe(2)
    vi.advanceTimersByTime(FLASH_MS)
    painter.draw()
    expect(fills()).toBe(1)
  })

  it('释放时退订订单簿与逐笔、作废没回来的历史，之后过了格界也不再要', async () => {
    const { painter, source } = await setup()
    painter.dispose()
    expect(source.stopped()).toBe(2)
    expect(source.requests[0].request.signal.aborted).toBe(true)
    vi.advanceTimersByTime(30 * 60_000)
    expect(source.requests).toHaveLength(1)
  })
})

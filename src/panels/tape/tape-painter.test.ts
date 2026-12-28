// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, DepthUpdate, Trade } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import { tapeSpec } from './spec'
import { TAPE_COLUMN_IDS } from './tape-draw'
import { CLEAR_COMMAND } from '../kit/toolbar/clear-command'
import type { TapeAlert } from '../kit/alerts/tape-alerts'
import { createTapePainter, type TapeAlertEvent, type TapePaintView, type TapeStatus } from './tape-painter'
import { tapeView } from './tape-settings'

function fakeCanvas() {
  const texts: string[] = []
  /** 铺满整行的底色（隔行、单笔高亮、提醒）。 */
  const fills: string[] = []
  /** 半透明的底色（单笔高亮、提醒）：颜色、左边、宽。 */
  const tints: [string, number, number][] = []
  const g = {
    fillStyle: '',
    font: '',
    textAlign: 'left',
    measureText: () => ({ width: 0 }),
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    setTransform() {},
    clearRect() {
      texts.length = 0
      fills.length = 0
      tints.length = 0
    },
    fillRect(x: number, _y: number, w: number) {
      // 整面铺底色那一笔算清屏，不计进矩形（画布不透明）。
      if (this.fillStyle === '#000') return
      if (w === 400) fills.push(String(this.fillStyle))
      if (this.globalAlpha < 1) tints.push([String(this.fillStyle), x, w])
    },
    fillText(text: string) {
      texts.push(text)
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, texts, fills, tints }
}

const trade = (id: string, price: number, amount: number, side: Trade['side'], time = 0): Trade => ({
  id,
  time,
  price,
  amount,
  side,
})
const PALETTE = {
  background: '#000',
  text: '#fff',
  muted: '#888',
  buy: '#0f0',
  sell: '#f00',
  neutral: '#ccc',
  between: '#00f',
  outside: '#fa0',
  separated: '#f60',
  altRow: null,
}

function setup(history: Promise<Trade[]>, settings = {}, alerts: TapeAlert[] = [], withDepth = false) {
  const { canvas, texts, fills, tints } = fakeCanvas()
  let push: ((batch: Trade[]) => void) | null = null
  let stopped = false
  let depth: ((update: DepthUpdate) => void) | null = null
  let depthStops = 0
  let depthSubs = 0
  const feed = {
    ...(withDepth
      ? {
          subscribeDepth: (_request: unknown, onDepth: (update: DepthUpdate) => void) => {
            depth = onDepth
            depthSubs += 1
            return () => {
              depthStops += 1
            }
          },
        }
      : {}),
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
      push = onTrades
      return () => {
        stopped = true
      }
    },
    getTrades: () => history,
  } as unknown as Datafeed
  const statuses: TapeStatus[] = []
  const rings: TapeAlertEvent[] = []
  const env: PainterEnv = {
    canvas,
    feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    gpu: { draw: () => false, error: () => null },
    report: (message) => {
      if ((message as TapeAlertEvent).type === 'alert') rings.push(message as TapeAlertEvent)
      else statuses.push(message as TapeStatus)
    },
  }
  const base = tapeView(
    { ...resolveSettings(tapeSpec, {}), ...settings },
    TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
  )
  const view: TapePaintView = {
    ...base,
    palette: PALETTE,
    font: '12px sans-serif',
    decimals: 1,
    frozen: false,
    alerts,
    bestLabels: { ask: '卖一', bid: '买一' },
  }
  const painter = createTapePainter(env, view, { width: 400, height: 100, ratio: 1 })
  return {
    painter,
    view,
    push: (batch: Trade[]) => push!(batch),
    depth: (update: DepthUpdate) => depth!(update),
    depthSubs: () => depthSubs,
    depthStops: () => depthStops,
    texts,
    fills,
    tints,
    statuses,
    rings,
    stopped: () => stopped,
  }
}

describe('逐笔成交带的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('读屏摘要：回报最近 3 笔（最新的在前），没变不重复报，清空后回到空（#474）', async () => {
    const { painter, push, statuses } = setup(Promise.resolve([]))
    await Promise.resolve()
    push([
      trade('a', 100, 1, 'sell', 1),
      trade('b', 101, 2, 'buy', 2),
      trade('c', 102, 3, 'buy', 3),
      trade('d', 103, 4, 'sell', 4),
    ])
    vi.advanceTimersByTime(500)
    expect(statuses.at(-1)?.recent).toEqual([
      { time: 4, side: 'sell', price: 103, amount: 4 },
      { time: 3, side: 'buy', price: 102, amount: 3 },
      { time: 2, side: 'buy', price: 101, amount: 2 },
    ])
    const reported = statuses.filter((status) => status.recent.length > 0).length
    vi.advanceTimersByTime(2000)
    expect(statuses.filter((status) => status.recent.length > 0).length).toBe(reported)
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    vi.advanceTimersByTime(500)
    expect(statuses.at(-1)?.recent).toEqual([])
  })

  it('先订后拉：历史回来之前到的实时成交排在前面，按 id 去重，最新的在最上面', async () => {
    let resolve: (trades: Trade[]) => void = () => {}
    const { painter, push, texts, statuses } = setup(
      new Promise((done) => {
        resolve = done
      }),
    )
    push([trade('c', 102, 1, 'buy', 3)])
    expect(statuses).toEqual([])
    resolve([trade('a', 100, 1, 'sell', 1), trade('b', 101, 1, 'buy', 2), trade('c', 102, 1, 'buy', 3)])
    vi.runAllTicks()
    await Promise.resolve()
    expect(statuses.at(-1)).toMatchObject({ ready: true })
    painter.draw()
    expect(texts.filter((text) => text.endsWith('.0') && Number(text) > 99)).toEqual(['102.0', '101.0', '100.0'])
  })

  it('全被筛掉时回报 filteredOut，放宽之后恢复', async () => {
    const { painter, texts, statuses } = setup(Promise.resolve([trade('a', 100, 1, 'sell')]), { side: 'buy' })
    await Promise.resolve()
    await Promise.resolve()
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ ready: true, filteredOut: true })
    expect(texts).toEqual([])
    painter.view({
      ...tapeView(
        resolveSettings(tapeSpec, {}),
        TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
      ),
      palette: PALETTE,
      font: '12px sans-serif',
      decimals: 1,
      frozen: false,
      alerts: [],
    })
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ filteredOut: false })
  })

  it('每半秒回报一次速率；释放时退订、停掉计时', async () => {
    const { push, statuses, painter, stopped } = setup(Promise.resolve([]))
    await Promise.resolve()
    await Promise.resolve()
    const now = Date.now()
    push([trade('a', 100, 1, 'buy', now - 1000), trade('b', 100, 1, 'buy', now)])
    vi.advanceTimersByTime(500)
    expect(statuses.at(-1)?.rate).toBeGreaterThan(0)
    painter.dispose()
    const count = statuses.length
    vi.advanceTimersByTime(2000)
    expect(statuses.length).toBe(count)
    expect(stopped()).toBe(true)
  })

  /** 画出来的价格（一位小数、在 90 以上的），从上到下。 */
  const prices = (texts: string[]) => texts.filter((text) => /^\d+\.\d$/.test(text) && Number(text) > 90)

  it('冻结：画面停在冻结那一刻，成交照收；解冻接上最新的', async () => {
    const { painter, view, push, texts } = setup(Promise.resolve([trade('a', 100, 1, 'buy', 1)]))
    await Promise.resolve()
    await Promise.resolve()
    painter.view({ ...view, frozen: true })
    push([trade('b', 101, 1, 'buy', 2)])
    painter.draw()
    expect(prices(texts)).toEqual(['100.0'])
    painter.view({ ...view, frozen: false })
    painter.draw()
    expect(prices(texts)).toEqual(['101.0', '100.0'])
  })

  it('清空：成交全清掉，设置不动；历史回来之前清空的，历史不要了', async () => {
    let resolve: (trades: Trade[]) => void = () => {}
    const { painter, push, texts } = setup(
      new Promise((done) => {
        resolve = done
      }),
    )
    push([trade('a', 100, 1, 'buy', 1)])
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    push([trade('b', 101, 1, 'buy', 2)])
    resolve([trade('old', 99, 1, 'buy', 0)])
    await Promise.resolve()
    await Promise.resolve()
    painter.draw()
    expect(prices(texts)).toEqual(['101.0'])
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    painter.draw()
    expect(prices(texts)).toEqual([])
  })

  it('累计成交：同一毫秒同方向的几笔画成一行，写末价；最小量按数量单位筛', async () => {
    const history = [trade('a', 100, 1, 'buy', 5), trade('b', 100.5, 2, 'buy', 5), trade('c', 99, 1, 'sell', 6)]
    const merged = setup(Promise.resolve(history), { cumulative: true, units: 'base' })
    await Promise.resolve()
    await Promise.resolve()
    merged.painter.draw()
    expect(prices(merged.texts)).toEqual(['99.0', '100.5'])
    const filtered = setup(Promise.resolve(history), { cumulative: true, units: 'base', cumulativeMin: 2 })
    await Promise.resolve()
    await Promise.resolve()
    filtered.painter.draw()
    expect(prices(filtered.texts)).toEqual(['100.5'])
    const single = setup(Promise.resolve(history))
    await Promise.resolve()
    await Promise.resolve()
    single.painter.draw()
    expect(prices(single.texts)).toEqual(['99.0', '100.5', '100.0'])
  })

  it('单笔高亮：不累计时，量在范围里的那一行铺底色；累计时不用', async () => {
    const history = [trade('a', 100, 5, 'buy', 1), trade('b', 100, 1, 'buy', 2)]
    const marked = setup(Promise.resolve(history), { units: 'base', separatedMin: 3 })
    await Promise.resolve()
    await Promise.resolve()
    marked.painter.draw()
    expect(marked.fills).toEqual(['#f60'])
    const merged = setup(Promise.resolve(history), { units: 'base', separatedMin: 3, cumulative: true })
    await Promise.resolve()
    await Promise.resolve()
    merged.painter.draw()
    expect(merged.fills).toEqual([])
  })

  const alert = (patch: Partial<TapeAlert>): TapeAlert => ({
    id: 'x',
    mode: 'cumulative',
    min: 0,
    max: 0,
    color: '#fc0',
    row: true,
    sound: false,
    tone: 'mid',
    ...patch,
  })

  it('提醒：合的那一行铺提醒的底色（整行，或只铺数量那一格）；累计成交看合成后的那一单', async () => {
    // 同一毫秒两笔主动买（1 + 2）：合成后 3 个币。
    const history = [trade('a', 100, 1, 'buy', 5), trade('b', 100, 2, 'buy', 5), trade('c', 100, 1, 'sell', 6)]
    const whole = setup(Promise.resolve(history), { units: 'base' }, [alert({ min: 3, color: '#abc' })])
    await Promise.resolve()
    await Promise.resolve()
    whole.painter.draw()
    expect(whole.fills).toEqual(['#abc', '#abc'])
    const cell = setup(Promise.resolve(history), { units: 'base' }, [alert({ min: 3, color: '#abc', row: false })])
    await Promise.resolve()
    await Promise.resolve()
    cell.painter.draw()
    expect(cell.fills).toEqual([])
    // 只铺数量那一格：九列等宽（各 400/9），数量是第三列。
    expect(cell.tints.map(([color, x, w]) => [color, Math.round(x), Math.round(w)])).toEqual([
      ['#abc', 89, 44],
      ['#abc', 89, 44],
    ])
  })

  it('响提醒：实时进来的成交合了要响的提醒才回报，打开时拉的历史不响；不响的提醒不回报', async () => {
    const loud = alert({ id: 'loud', mode: 'ask', min: 2, sound: true, tone: 'high' })
    const quiet = alert({ id: 'quiet', mode: 'ask', min: 2 })
    const { push, rings } = setup(Promise.resolve([trade('old', 100, 5, 'buy', 1)]), { units: 'base' }, [loud, quiet])
    await Promise.resolve()
    await Promise.resolve()
    expect(rings).toEqual([])
    push([trade('small', 100, 1, 'buy', 2)])
    expect(rings).toEqual([])
    push([trade('big', 100, 3, 'buy', 3), trade('big2', 100, 4, 'buy', 4)])
    expect(rings).toEqual([{ type: 'alert', id: 'loud', tone: 'high' }])
  })

  it('响提醒按画面上的行：已经有的成交重推不响；被筛掉的不响；一单分两批到时，合成后够量就响', async () => {
    const loud = alert({ id: 'loud', mode: 'bid', min: 1, sound: true })
    const filtered = setup(Promise.resolve([trade('old', 100, 5, 'sell', 1)]), { units: 'base', side: 'buy' }, [loud])
    await Promise.resolve()
    await Promise.resolve()
    filtered.push([trade('old', 100, 5, 'sell', 1), trade('sell', 100, 5, 'sell', 2)])
    expect(filtered.rings).toEqual([])
    const repeat = setup(Promise.resolve([trade('old', 100, 5, 'sell', 1)]), { units: 'base' }, [loud])
    await Promise.resolve()
    await Promise.resolve()
    repeat.push([trade('old', 100, 5, 'sell', 1)])
    expect(repeat.rings).toEqual([])
    const split = setup(Promise.resolve([]), { units: 'base' }, [alert({ id: 'order', min: 5, sound: true })])
    await Promise.resolve()
    await Promise.resolve()
    split.push([trade('p1', 100, 3, 'buy', 7)])
    expect(split.rings).toEqual([])
    split.push([trade('p2', 100, 3, 'buy', 7)])
    expect(split.rings.map((ring) => ring.id)).toEqual(['order'])
  })

  it('速率按设置的窗口算；买方强弱跟着回报，关掉就是 null', async () => {
    const now = Date.now()
    const { statuses } = setup(
      Promise.resolve([trade('b', 100, 1, 'sell', now - 3_000), trade('a', 100, 1, 'buy', now - 1_000)]),
      { speedWindow: 2 },
    )
    await Promise.resolve()
    await Promise.resolve()
    vi.advanceTimersByTime(500)
    expect(statuses.at(-1)).toMatchObject({ rate: 0.5 })
    expect(statuses.at(-1)!.strength).toBeGreaterThan(0.5)
    const off = setup(Promise.resolve([trade('a', 100, 1, 'buy', now)]), { showStrength: false })
    await Promise.resolve()
    await Promise.resolve()
    vi.advanceTimersByTime(500)
    expect(off.statuses.at(-1)).toMatchObject({ strength: null })
  })

  it('当前买一卖一：钉在最上面两行（卖一在上），成交从下面开始；订单簿更新跟着变', async () => {
    const t = setup(Promise.resolve([trade('a', 100.5, 1, 'buy')]), { units: 'base' }, [], true)
    await Promise.resolve()
    await Promise.resolve()
    t.depth({
      time: 1,
      snapshot: true,
      bids: [
        { price: 100, amount: 7 },
        { price: 99, amount: 1 },
      ],
      asks: [{ price: 101, amount: 3 }],
    })
    t.painter.draw()
    expect(t.texts).toEqual(expect.arrayContaining(['101.0', '3.00', '卖一', '100.0', '7.00', '买一', '100.5']))
    expect(t.texts.indexOf('101.0')).toBeLessThan(t.texts.indexOf('100.0'))
    expect(t.texts.indexOf('100.0')).toBeLessThan(t.texts.indexOf('100.5'))
    t.depth({ time: 2, snapshot: false, bids: [{ price: 100, amount: 0 }], asks: [] })
    t.painter.draw()
    expect(t.texts).toContain('99.0')
    expect(t.texts).not.toContain('100.0')
  })

  it('当前买一卖一：$ 模式与成交行同一单位（价格 × 挂单量），不在数量列里混币和金额（#1663）', async () => {
    const t = setup(Promise.resolve([trade('a', 100.5, 1, 'buy')]), { units: 'usd' }, [], true)
    await Promise.resolve()
    await Promise.resolve()
    t.depth({ time: 1, snapshot: true, bids: [{ price: 100, amount: 7 }], asks: [{ price: 101, amount: 3 }] })
    t.painter.draw()
    expect(t.texts).toEqual(expect.arrayContaining(['$303', '$700']))
    expect(t.texts).not.toContain('3.00')
    expect(t.texts).not.toContain('7.00')
  })

  it('当前买一卖一：设置里关掉不订订单簿、不画；数据源没有订单簿也不画；订单簿没到画「—」', async () => {
    const off = setup(Promise.resolve([trade('a', 100.5, 1, 'buy')]), { showBest: false }, [], true)
    await Promise.resolve()
    await Promise.resolve()
    off.painter.draw()
    expect(off.depthSubs()).toBe(0)
    expect(off.texts).not.toContain('买一')
    const none = setup(Promise.resolve([trade('a', 100.5, 1, 'buy')]))
    await Promise.resolve()
    await Promise.resolve()
    none.painter.draw()
    expect(none.texts).not.toContain('买一')
    const wait = setup(Promise.resolve([trade('a', 100.5, 1, 'buy')]), {}, [], true)
    await Promise.resolve()
    await Promise.resolve()
    wait.painter.draw()
    expect(wait.texts).toEqual(expect.arrayContaining(['—', '卖一', '买一']))
    // 运行中关掉就退订。
    wait.painter.view({ ...wait.view, showBest: false })
    expect(wait.depthStops()).toBe(1)
  })

  it('当前买一卖一：冻结时停在冻结那一刻', async () => {
    const t = setup(Promise.resolve([trade('a', 100.5, 1, 'buy')]), {}, [], true)
    await Promise.resolve()
    await Promise.resolve()
    t.depth({ time: 1, snapshot: true, bids: [{ price: 100, amount: 7 }], asks: [{ price: 101, amount: 3 }] })
    t.painter.view({ ...t.view, frozen: true })
    t.depth({ time: 2, snapshot: true, bids: [{ price: 98, amount: 7 }], asks: [{ price: 103, amount: 3 }] })
    t.painter.draw()
    expect(t.texts).toContain('101.0')
    expect(t.texts).not.toContain('103.0')
  })
})

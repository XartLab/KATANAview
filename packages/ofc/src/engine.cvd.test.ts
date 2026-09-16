// engine.cvd.test.ts —— CVD 子面板（cvd-indicator.md v2 / CERE-339）的无头渲染回归：
// 记录型 Canvas2D 替身断言"画了什么"——三种 style（line / candles / bars）的绘制调用差异、底部 delta 直方图（alpha 0.5）、
// 背离线 setLineDash([4,3]) + 卖色、both 源无 spot 流时标签 "CVD (futures)"、reliable 段开关（默认关 = 整条实线）、
// 悬停 tooltip 单行文案 + Delta% 行。范式同 engine.footprint.test.ts。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { OFC_DEFAULT_OPTIONS } from './options'
import { layoutPanes } from './render/panes'
import type { FootprintBar } from './types'

type Call = {
  fn: string
  args: unknown[]
  fillStyle: string
  strokeStyle: string
  lineWidth: number
  font: string
  textAlign: string
  lineDash: number[]
}

function makeRecorder() {
  const calls: Call[] = []
  const state = { fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0, globalAlpha: 1 }
  let lineDash: number[] = []
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args, ...state, lineDash })
    }
  const ctx: Record<string, unknown> = {
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    drawImage: rec('drawImage'),
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: (d: number[]) => {
      lineDash = d.slice()
      calls.push({ fn: 'setLineDash', args: [d.slice()], ...state, lineDash })
    },
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  for (const k of Object.keys(state) as Array<keyof typeof state>) {
    Object.defineProperty(ctx, k, {
      get: () => state[k],
      set: (v) => {
        ;(state as Record<string, unknown>)[k] = v
      },
    })
  }
  return { ctx, calls }
}

function makeCanvas(clientWidth = 900, clientHeight = 500) {
  const { ctx, calls } = makeRecorder()
  const listeners = new Map<string, EventListener>()
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: '', cursor: '' },
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
    setAttribute: () => {},
  }
  return { canvas, calls, listeners }
}

let pending: FrameRequestCallback | null = null

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  const g = globalThis as Record<string, unknown>
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    pending = cb
    return 1
  }
  g.cancelAnimationFrame = () => {
    pending = null
  }
  g.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {} }
})

afterEach(() => {
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

const TICK = 0.01
const T0 = 1_700_000_000

function bar(time: number, levels: Array<[price: number, bid: number, ask: number]>, oc?: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: oc ? oc[0] : prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: oc ? oc[1] : prices[prices.length - 1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 四根 bar，delta 依次 +4 / −9 / +2 / −9（全部非零 → 直方图 4 根、reliable 从第 3 根起） */
function fourBars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]], [100.02, 100.0]),
    bar(T0 + 60, [[100.04, 2, 9], [100.03, 5, 5], [100.02, 20, 4], [100.01, 3, 3]], [100.01, 100.04]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]], [100.05, 100.03]),
    bar(T0 + 180, [[100.03, 1, 1], [100.02, 15, 2], [100.01, 9, 9], [100.0, 0, 4]], [100.03, 100.0]),
  ]
}

/** 十根 bar：价格摆动高点 @2=100.03 / @7=100.04，delta 前 3 根 +10、其后 −5 → Regular Bearish（2 → 7） */
function divergenceBars(): FootprintBar[] {
  const highs = [100.01, 100.02, 100.03, 100.02, 100.01, 100.02, 100.03, 100.04, 100.03, 100.02]
  return highs.map((h, i) => {
    const up = i < 3
    const b = bar(T0 + i * 60, [[h, up ? 0 : 5, up ? 10 : 0], [99.9, 0, 0]], [99.9, h])
    return { ...b, high: h, low: 99.9 }
  })
}

// 默认主题：up #26a69a / down #ef5350（withAlpha 后为 rgba 前缀）
const UP = '#26a69a'
const DOWN = '#ef5350'
const UP_RGB = 'rgba(38, 166, 154'
const DOWN_RGB = 'rgba(239, 83, 80'
const alphaOf = (style: string) => Number(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/.exec(style)?.[1] ?? NaN)
const isThemeColor = (style: string) => style.startsWith(UP_RGB) || style.startsWith(DOWN_RGB)

const PANE = layoutPanes(900, 500, OFC_DEFAULT_OPTIONS.axisWidth, OFC_DEFAULT_OPTIONS.axisHeight, [{ kind: 'cvd', height: OFC_DEFAULT_OPTIONS.cvdPaneHeight }]).panes[0]
const inPane = (c: Call) => Number(c.args[1]) >= PANE.top

function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas(900, 500)
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, showCvdPane: true, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

function draw(engine: OrderflowChartEngine, bars: FootprintBar[] = fourBars()) {
  engine.setBars(bars, TICK)
  engine.setLast(100.01)
  pumpFrame()
}

const fills = (calls: Call[]) => calls.filter((c) => c.fn === 'fillRect')
const texts = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText')
/** 面板内的 stroke：按最近一次 moveTo 的 y 判定（主图的现价线 [4,3] / POC 线 [4,4] 都在面板之上，排除掉） */
function paneStrokes(calls: Call[]): Call[] {
  const out: Call[] = []
  let lastY = -Infinity
  for (const c of calls) {
    if (c.fn === 'moveTo') lastY = Number(c.args[1])
    else if (c.fn === 'stroke' && lastY >= PANE.top) out.push(c)
  }
  return out
}
/** CVD 折线段：1.5px 描边 */
const lineSegs = (calls: Call[]) => paneStrokes(calls).filter((c) => c.lineWidth === 1.5 && isThemeColor(c.strokeStyle))
/** 底部 delta 直方图：面板内、主题色、alpha 0.5 */
const histFills = (calls: Call[]) => fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 0.5)

describe('CVD 子面板 · style=line（默认）', () => {
  it('折线：bar−1 段 1.5px 实线（不设 [4,4] 虚线）、颜色随 delta 方向；标签 CVD', () => {
    const { engine, calls } = mount()
    draw(engine)
    const segs = lineSegs(calls)
    expect(segs).toHaveLength(3)
    for (const s of segs) {
      expect(s.lineDash).toEqual([])
      expect(alphaOf(s.strokeStyle)).toBe(1)
    }
    // delta −9 / +2 / −9 → 卖 / 买 / 卖
    expect(segs.map((s) => (s.strokeStyle.startsWith(UP_RGB) ? 'up' : 'down'))).toEqual(['down', 'up', 'down'])
    expect(calls.some((c) => c.fn === 'setLineDash' && JSON.stringify(c.args[0]) === '[4,4]')).toBe(false)
    expect(texts(calls).some((c) => c.args[0] === 'CVD')).toBe(true)
    engine.detach()
  })

  it('底部 delta 直方图：每根非零 delta bar 一个 alpha 0.5 的柱，贴面板底；关掉后没有', () => {
    const { engine, calls } = mount()
    draw(engine)
    const hist = histFills(calls)
    expect(hist).toHaveLength(4)
    const bottom = PANE.top + PANE.height - 4
    for (const h of hist) expect(Number(h.args[1]) + Number(h.args[3])).toBeCloseTo(bottom, 6)
    expect(hist.map((h) => (h.fillStyle.startsWith(UP_RGB) ? 'up' : 'down'))).toEqual(['up', 'down', 'up', 'down'])
    engine.detach()

    const off = mount({ cvdShowDeltaHistogram: false })
    draw(off.engine)
    expect(histFills(off.calls)).toHaveLength(0)
    off.engine.detach()
  })

  it('reliable 段开关（默认关）：开后前段虚线 [4,4] alpha 0.4，其余实线', () => {
    const { engine, calls } = mount({ cvdReliableSegments: true })
    draw(engine)
    const segs = lineSegs(calls)
    expect(segs).toHaveLength(3)
    // 第 2 根 bar 才凑满连续 2 个非零 → 第 1 段不可靠，后两段可靠
    expect(segs.map((s) => s.lineDash)).toEqual([[4, 4], [], []])
    expect(segs.map((s) => alphaOf(s.strokeStyle))).toEqual([0.4, 1, 1])
    engine.detach()
  })

  it('both 源、宿主无 spot 流 → 降级为 futures，标签 "CVD (futures)"；spot 同样', () => {
    const both = mount({ cvdSource: 'both' })
    draw(both.engine)
    expect(texts(both.calls).some((c) => c.args[0] === 'CVD (futures)')).toBe(true)
    expect(lineSegs(both.calls)).toHaveLength(3)
    both.engine.detach()
    const spot = mount({ cvdSource: 'spot' })
    draw(spot.engine)
    expect(texts(spot.calls).some((c) => c.args[0] === 'CVD (futures)')).toBe(true)
    spot.engine.detach()
  })
})

describe('CVD 子面板 · style=candles', () => {
  it('每根 bar 一根 1px 影线 stroke + 一个 alpha 0.9 实体 fillRect；没有 1.5px 折线', () => {
    const { engine, calls } = mount({ cvdStyle: 'candles' })
    draw(engine)
    expect(lineSegs(calls)).toHaveLength(0)
    const bodies = fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 0.9)
    expect(bodies).toHaveLength(4)
    // 阳买色 / 阴卖色：delta +4 / −9 / +2 / −9
    expect(bodies.map((b) => (b.fillStyle.startsWith(UP_RGB) ? 'up' : 'down'))).toEqual(['up', 'down', 'up', 'down'])
    const wicks = paneStrokes(calls).filter((c) => c.lineWidth === 1 && (c.strokeStyle === UP || c.strokeStyle === DOWN))
    expect(wicks).toHaveLength(4)
    // 直方图仍在
    expect(histFills(calls)).toHaveLength(4)
    engine.detach()
  })
})

describe('CVD 子面板 · style=bars', () => {
  it('每根 bar 一个 alpha 0.8 柱（零线起）；没有折线、没有实体', () => {
    const { engine, calls } = mount({ cvdStyle: 'bars' })
    draw(engine)
    expect(lineSegs(calls)).toHaveLength(0)
    const cols = fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 0.8)
    expect(cols).toHaveLength(4)
    expect(cols.map((b) => (b.fillStyle.startsWith(UP_RGB) ? 'up' : 'down'))).toEqual(['up', 'down', 'up', 'down'])
    expect(fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 0.9)).toHaveLength(0)
    engine.detach()
  })
})

describe('CVD 子面板 · 背离线', () => {
  it('cvdShowDivergence 开：Regular Bearish 一条 1px [4,3] 虚线、卖色；关：没有 [4,3]', () => {
    const on = mount({ cvdShowDivergence: true })
    draw(on.engine, divergenceBars())
    const div = paneStrokes(on.calls).filter((c) => JSON.stringify(c.lineDash) === '[4,3]')
    expect(div).toHaveLength(1)
    expect(div[0].strokeStyle).toBe(DOWN)
    expect(div[0].lineWidth).toBe(1)
    on.engine.detach()

    const off = mount()
    draw(off.engine, divergenceBars())
    expect(paneStrokes(off.calls).some((c) => JSON.stringify(c.lineDash) === '[4,3]')).toBe(false)
    off.engine.detach()
  })
})

describe('CVD 子面板 · 悬停', () => {
  it('tooltip 单行 "CVD: … · Delta: … · Bar #3 · HH:MM" + 面板头右侧 Delta% 行', () => {
    const { engine, calls, listeners } = mount()
    draw(engine)
    calls.length = 0
    // 最后一根 bar 中心 x = 836 − 40，y 落在 CVD 面板内
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 796, clientY: PANE.top + 60 } as unknown as Event)
    pumpFrame()
    const tip = texts(calls).find((c) => String(c.args[0]).startsWith('CVD: '))
    expect(tip).toBeDefined()
    expect(String(tip!.args[0])).toMatch(/^CVD: -12 · Delta: -9 · Bar #3 · \d{2}:\d{2}$/)
    const pct = texts(calls).find((c) => c.textAlign === 'right' && /^Δ -9 \(-[\d.]+%\)$/.test(String(c.args[0])))
    expect(pct).toBeDefined()
    engine.detach()
  })
})

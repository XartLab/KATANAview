// engine.delta.test.ts —— Delta strip 薄面板（delta-histogram.md §2 / RENDERING-SPEC §5 / CERE-333）的无头渲染回归：
// 记录型 Canvas2D 替身断言"画了什么"——72px 默认高、拖到 PANE_MIN_H=40 下限、bars / candles 两种画法的绘制调用差异、
// 零线 1px #262635 实线、累计线 1.5px（never 3 段 / session 隔夜断成 2 段并从 0 重累计）、悬停 tooltip 文案不变 + Σ 读数。
// 范式同 engine.cvd.test.ts。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computeCvd } from './cvd'
import { OrderflowChartEngine } from './engine'
import { OFC_DEFAULT_OPTIONS } from './options'
import { DELTA_STRIP_ZERO_LINE } from './render/delta-strip'
import { layoutPanes, PANE_DIVIDER_H, PANE_MIN_H } from './render/panes'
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

/** 四根 bar，delta 依次 +4 / −9 / +2 / −9 */
function fourBars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]], [100.02, 100.0]),
    bar(T0 + 60, [[100.04, 2, 9], [100.03, 5, 5], [100.02, 20, 4], [100.01, 3, 3]], [100.01, 100.04]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]], [100.05, 100.03]),
    bar(T0 + 180, [[100.03, 1, 1], [100.02, 15, 2], [100.01, 9, 9], [100.0, 0, 4]], [100.03, 100.0]),
  ]
}

/** 后两根隔夜（+24h）：session（≥ 4h）与 daily（跨 UTC 日界）都在第 3 根重置 */
function overnightBars(): FootprintBar[] {
  return fourBars().map((b, i) => (i >= 2 ? { ...b, time: b.time + 86400 } : b))
}

// 默认主题：up #26a69a / down #ef5350（withAlpha 后为 rgba 前缀）
const UP = '#26a69a'
const DOWN = '#ef5350'
const UP_RGB = 'rgba(38, 166, 154'
const DOWN_RGB = 'rgba(239, 83, 80'
const alphaOf = (style: string) => Number(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/.exec(style)?.[1] ?? NaN)
const isThemeColor = (style: string) => style.startsWith(UP_RGB) || style.startsWith(DOWN_RGB)

/** 只开 Delta strip 的 900×500 布局：72 + 4 ≤ 45% → 不压缩 */
const PANE = layoutPanes(900, 500, OFC_DEFAULT_OPTIONS.axisWidth, OFC_DEFAULT_OPTIONS.axisHeight, [{ kind: 'delta', height: OFC_DEFAULT_OPTIONS.deltaPaneHeight }]).panes[0]
const INNER_TOP = PANE.top + 18
const INNER_H = PANE.height - 18 - 4
const Y0 = INNER_TOP + INNER_H / 2
const inPane = (c: Call) => Number(c.args[1]) >= PANE.top

function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas(900, 500)
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, showDeltaPane: true, ...opts })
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
/** 面板内的 stroke：按最近一次 moveTo 的 y 判定（主图的现价线 / POC 线都在面板之上） */
function paneStrokes(calls: Call[]): Call[] {
  const out: Call[] = []
  let lastY = -Infinity
  for (const c of calls) {
    if (c.fn === 'moveTo') lastY = Number(c.args[1])
    else if (c.fn === 'stroke' && lastY >= PANE.top) out.push(c)
  }
  return out
}
/** 柱：面板内、主题色、alpha 0.8 */
const barFills = (calls: Call[]) => fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 0.8)
/** 蜡烛实体：面板内、主题色、alpha 0.9 */
const bodyFills = (calls: Call[]) => fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 0.9)
/** 蜡烛影线：面板内 1px、纯主题色 stroke */
const wickStrokes = (calls: Call[]) => paneStrokes(calls).filter((c) => c.lineWidth === 1 && (c.strokeStyle === UP || c.strokeStyle === DOWN))
/** 累计线段：1.5px 描边、纯主题色（不带 alpha） */
const cumSegs = (calls: Call[]) => paneStrokes(calls).filter((c) => c.lineWidth === 1.5 && (c.strokeStyle === UP || c.strokeStyle === DOWN))
/** 零线：#262635 1px */
const zeroLines = (calls: Call[]) => paneStrokes(calls).filter((c) => c.strokeStyle === DELTA_STRIP_ZERO_LINE)

const pointer = (listeners: Map<string, EventListener>) => (type: string, x: number, y: number) =>
  listeners.get(type)!({ pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, preventDefault: () => {} } as unknown as Event)

describe('Delta strip · 高度（RENDERING-SPEC §5）', () => {
  it('默认 72px（deltaPaneHeight）：paneLayout.delta = 72，面板底 fillRect 高 72，标签 DELTA', () => {
    expect(OFC_DEFAULT_OPTIONS.deltaPaneHeight).toBe(72)
    expect(PANE.height).toBe(72)
    const { engine, calls } = mount()
    draw(engine)
    expect(engine.paneLayout.delta).toBe(72)
    const bg = fills(calls).find((c) => c.args[0] === 0 && c.args[1] === PANE.top && c.args[2] === 900 && c.args[3] === 72)
    expect(bg).toBeDefined()
    expect(texts(calls).some((c) => c.args[0] === 'DELTA')).toBe(true)
    engine.detach()
  })

  it('拖分隔手柄往下：钳到 PANE_MIN_H = 40 下限；双击手柄复位 72', () => {
    expect(PANE_MIN_H).toBe(40)
    const { engine, listeners } = mount()
    draw(engine)
    const ev = pointer(listeners)
    const dividerY = PANE.dividerTop + PANE_DIVIDER_H / 2
    ev('pointerdown', 300, dividerY)
    ev('pointermove', 300, dividerY + 20) // 72 − 20 = 52
    expect(engine.paneLayout.delta).toBe(52)
    ev('pointermove', 300, dividerY + 200) // 72 − 200 < 40 → 40
    expect(engine.paneLayout.delta).toBe(40)
    ev('pointerup', 300, dividerY + 200)
    expect(engine.paneLayout.delta).toBe(40)
    expect(engine.viewOffset).toBe(0) // 拖手柄不平移视图
    pumpFrame()
    // 40px 面板的手柄位置：avail 480 − (40 + 4)
    listeners.get('dblclick')!({ clientX: 300, clientY: 480 - 44 + 2 } as unknown as Event)
    expect(engine.paneLayout.delta).toBe(72)
    engine.detach()
  })
})

describe('Delta strip · style=bars（默认）', () => {
  it('每根非零 delta bar 一个 alpha 0.8 柱（正买色向上 / 负卖色向下）；无影线、无实体；右轴 +9 / 0 / -9', () => {
    const { engine, calls } = mount()
    draw(engine)
    const cols = barFills(calls)
    expect(cols).toHaveLength(4)
    expect(cols.map((c) => (c.fillStyle.startsWith(UP_RGB) ? 'up' : 'down'))).toEqual(['up', 'down', 'up', 'down'])
    // 正：底边在零线；负：顶边在零线
    expect(Number(cols[0].args[1]) + Number(cols[0].args[3])).toBeCloseTo(Y0, 6)
    expect(Number(cols[1].args[1])).toBeCloseTo(Y0, 6)
    expect(cols[0].args[2]).toBe(79) // barW − 1
    expect(wickStrokes(calls)).toHaveLength(0)
    expect(bodyFills(calls)).toHaveLength(0)
    expect(cumSegs(calls)).toHaveLength(0)
    const labels = texts(calls).map((c) => String(c.args[0]))
    expect(labels).toEqual(expect.arrayContaining(['+9', '0', '-9']))
    engine.detach()
  })

  it('零线：1px #262635 实线（不再是主题 zeroLine 虚线）', () => {
    const { engine, calls } = mount()
    draw(engine)
    const z = zeroLines(calls)
    expect(z).toHaveLength(1)
    expect(z[0].lineWidth).toBe(1)
    expect(z[0].lineDash).toEqual([])
    // 零线 y 落在面板内容区中线（半像素对齐）
    const zeroMove = calls.findIndex((c) => c === z[0])
    const mv = calls.slice(0, zeroMove).reverse().find((c) => c.fn === 'moveTo')!
    expect(mv.args[1]).toBe(Math.round(Y0) + 0.5)
    expect(mv.args[0]).toBe(0)
    engine.detach()
  })
})

describe('Delta strip · style=candles（ATAS delta candles）', () => {
  it('每根 bar 一根 1px 影线 stroke + 一个 alpha 0.9 实体（零线到 close）；没有 alpha 0.8 柱；右轴按 |high|/|low| 最大值 16 定标', () => {
    const { engine, calls } = mount({ deltaStripStyle: 'candles' })
    draw(engine)
    expect(barFills(calls)).toHaveLength(0)
    const bodies = bodyFills(calls)
    expect(bodies).toHaveLength(4)
    expect(bodies.map((b) => (b.fillStyle.startsWith(UP_RGB) ? 'up' : 'down'))).toEqual(['up', 'down', 'up', 'down'])
    expect(bodies[0].args[2]).toBe(78) // barW − 2
    // bar0 close +4：实体底边贴零线；bar1 close −9：实体顶边贴零线
    expect(Number(bodies[0].args[1]) + Number(bodies[0].args[3])).toBeCloseTo(Y0, 6)
    expect(Number(bodies[1].args[1])).toBeCloseTo(Y0, 6)
    const wicks = wickStrokes(calls)
    expect(wicks).toHaveLength(4)
    expect(wicks.map((w) => (w.strokeStyle === UP ? 'up' : 'down'))).toEqual(['up', 'down', 'up', 'down'])
    const labels = texts(calls).map((c) => String(c.args[0]))
    expect(labels).toEqual(expect.arrayContaining(['+16', '0', '-16']))
    expect(labels).not.toContain('+9')
    expect(zeroLines(calls)).toHaveLength(1)
    engine.detach()
  })

  it('setOptions 运行期切换 bars ↔ candles；非法值忽略', () => {
    const { engine, calls } = mount()
    draw(engine)
    expect(barFills(calls)).toHaveLength(4)
    calls.length = 0
    engine.setOptions({ deltaStripStyle: 'candles' })
    pumpFrame()
    expect(barFills(calls)).toHaveLength(0)
    expect(bodyFills(calls)).toHaveLength(4)
    calls.length = 0
    engine.setOptions({ deltaStripStyle: 'sticks' as unknown as 'bars' })
    pumpFrame()
    expect(bodyFills(calls)).toHaveLength(4) // 仍是 candles
    engine.detach()
  })
})

describe('Delta strip · 累计线', () => {
  it('showCumulativeLine 开：bar−1 = 3 段 1.5px 折线，颜色随段末 delta 方向；默认关：没有 1.5px', () => {
    const on = mount({ showCumulativeLine: true })
    draw(on.engine)
    const segs = cumSegs(on.calls)
    expect(segs).toHaveLength(3)
    expect(segs.map((s) => (s.strokeStyle === UP ? 'up' : 'down'))).toEqual(['down', 'up', 'down'])
    for (const s of segs) expect(s.lineDash).toEqual([])
    // 累计线画在柱与零线之后（叠在最上面）
    const lastBar = on.calls.lastIndexOf(barFills(on.calls)[3])
    const zeroAt = on.calls.indexOf(zeroLines(on.calls)[0])
    const firstSeg = on.calls.indexOf(segs[0])
    expect(firstSeg).toBeGreaterThan(lastBar)
    expect(firstSeg).toBeGreaterThan(zeroAt)
    // 柱照画
    expect(barFills(on.calls)).toHaveLength(4)
    on.engine.detach()

    const off = mount()
    draw(off.engine)
    expect(cumSegs(off.calls)).toHaveLength(0)
    off.engine.detach()
  })

  it('cumulativeReset=session：隔夜 bar 处断线（2 段）并从 0 重新累计；never 不断（3 段）；daily 同 session', () => {
    const bars = overnightBars()
    const cum = computeCvd(bars, { reset: 'session' })
    expect(cum.map((p) => p.reset)).toEqual([false, false, true, false])
    expect(cum[2].cvd).toBe(bars[2].delta) // 新段从 0 起 → 等于该 bar 的 delta（+2）
    expect(cum.map((p) => p.cvd)).toEqual([4, -5, 2, -7])

    const session = mount({ showCumulativeLine: true, cumulativeReset: 'session' })
    draw(session.engine, bars)
    expect(cumSegs(session.calls)).toHaveLength(2)
    session.engine.detach()

    const never = mount({ showCumulativeLine: true, cumulativeReset: 'never' })
    draw(never.engine, bars)
    expect(cumSegs(never.calls)).toHaveLength(3)
    never.engine.detach()

    const daily = mount({ showCumulativeLine: true, cumulativeReset: 'daily' })
    draw(daily.engine, bars)
    expect(cumSegs(daily.calls)).toHaveLength(2)
    daily.engine.detach()
  })

  it('setOptions 运行期切换 reset 模式立即生效（缓存按 reset 键失效）', () => {
    const { engine, calls } = mount({ showCumulativeLine: true })
    draw(engine, overnightBars())
    expect(cumSegs(calls)).toHaveLength(3)
    calls.length = 0
    engine.setOptions({ cumulativeReset: 'session' })
    pumpFrame()
    expect(cumSegs(calls)).toHaveLength(2)
    calls.length = 0
    engine.setOptions({ showCumulativeLine: false })
    pumpFrame()
    expect(cumSegs(calls)).toHaveLength(0)
    engine.detach()
  })
})

describe('Delta strip · 悬停', () => {
  it('tooltip 文案不变："Bar 3 | Delta: -9 | Buy: 16 | Sell: 25"；悬停柱 alpha 1 + 描边；累计线开时面板头右侧 "Σ -12"', () => {
    const { engine, calls, listeners } = mount({ showCumulativeLine: true })
    draw(engine)
    calls.length = 0
    // 最后一根 bar 中心 x = 836 − 40，y 落在 Delta 面板内
    pointer(listeners)('pointermove', 796, PANE.top + 40)
    pumpFrame()
    const tip = texts(calls).map((c) => String(c.args[0]))
    expect(tip).toContain('Bar 3 | Delta: -9 | Buy: 16 | Sell: 25')
    expect(tip).toContain('Σ -12')
    const hot = fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 1)
    expect(hot).toHaveLength(1)
    expect(hot[0].fillStyle.startsWith(DOWN_RGB)).toBe(true)
    expect(barFills(calls)).toHaveLength(3)
    expect(calls.some((c) => c.fn === 'strokeRect' && inPane(c) && c.strokeStyle.startsWith('rgba(') && c.lineWidth === 1)).toBe(true)
    engine.detach()
  })

  it('候选蜡烛悬停：实体 alpha 1；累计线关时没有 Σ', () => {
    const { engine, calls, listeners } = mount({ deltaStripStyle: 'candles' })
    draw(engine)
    calls.length = 0
    pointer(listeners)('pointermove', 796, PANE.top + 40)
    pumpFrame()
    const hot = fills(calls).filter((c) => inPane(c) && isThemeColor(c.fillStyle) && alphaOf(c.fillStyle) === 1)
    expect(hot).toHaveLength(1)
    expect(bodyFills(calls)).toHaveLength(3)
    expect(texts(calls).some((c) => String(c.args[0]).startsWith('Σ'))).toBe(false)
    engine.detach()
  })
})

// engine.heat-signals.test.ts —— CERE-338 引擎级无头回归：Depth Profile（三种源的条长 / 亮度 / 长度）、
// Wall Signals（三列合成深度 → 墙 `W …` + 竖线 / pulled × / iceberg ↻；自动阈值；默认关）、Magnifier（悬停热图格文案精确；默认开；单位后缀）。
// 与 engine.heat.test.ts 同款记录型 Canvas2D 替身：热力光栅落在离屏 recorder，标记 / profile / tooltip 落在主 ctx。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { fmt } from './paint'
import { deriveTick } from './scale'
import { DEPTH_PROFILE_BASE_RATIO } from './render/heat-depth-profile'
import { ICEBERG_COLOR, ICEBERG_GLYPH, PULLED_COLOR, PULLED_GLYPH, wallLabel, WALL_GLYPH_FONT, WALL_SIGNAL_FONT } from './render/heat-walls'
import { TOOLTIP_FONT } from './render/tooltip'
import type { FootprintBar, OrderBook } from './types'

type Call = { fn: string; args: unknown[]; fillStyle: string; strokeStyle: string; font: string; textAlign: string; lineWidth: number; globalAlpha: number }

function makeRecorder() {
  const calls: Call[] = []
  const state = { fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0, globalAlpha: 1 }
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args, ...state })
    }
  const ctx = {
    ...state,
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
    setLineDash: rec('setLineDash'),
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
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') return null
      const { ctx } = makeRecorder()
      return { width: 300, height: 150, getContext: () => ctx, setAttribute: () => {}, style: {} }
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

const TICK = 0.01
const T0 = 1_700_000_000
const PLOT_W = 836 // 900 − 64 价格轴
const PLOT_H = 480 // 500 − 20 时间轴（引擎出厂无统计行）

/** 同一价格区间 [low, high] 的 bar（档位每 tick 一档、小量），便于把热图行 / 钳制固定住 */
function rangeBar(time: number, low: number, high: number): FootprintBar {
  const levels = []
  for (let p = low; p <= high + 1e-9; p += TICK) levels.push({ price: Number(p.toFixed(4)), bidVolume: 2, askVolume: 2 })
  const total = levels.length * 4
  return { time, open: low, high, low, close: high, levels, totalVolume: total, delta: 0, bidVolume: total / 2, askVolume: total / 2, pocPrice: levels[0].price, pocVolume: 4 }
}

function mount(opts: ConstructorParameters<typeof OrderflowChartEngine>[0] = {}, size: [number, number] = [900, 500]) {
  const made = makeCanvas(size[0], size[1])
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

const hhmm = (ts: number) => {
  const d = new Date(ts * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/* ---------- Wall Signals ---------- */

/** 9 根 bar：区间 [100.00, 100.04]，第 3 根 low = 100.02（100.01 未被触及 → pulled）；
 *  100.01 大买墙在 0,1,2 / 4,5,6 / 8：第 3 根消失 = pulled，第 7 根消失且被触及 = 吃掉，第 8 根回填 = iceberg */
function wallScenario() {
  const bars: FootprintBar[] = []
  const books: OrderBook[] = []
  for (let i = 0; i < 9; i++) {
    bars.push(rangeBar(T0 + i * 60, i === 3 ? 100.02 : 100.0, 100.04))
    const bids: [number, number][] = [[100.0, 10]]
    if ([0, 1, 2, 4, 5, 6, 8].includes(i)) bids.push([100.01, 5000])
    books.push({ bids, asks: [[100.03, 10]] })
  }
  return { bars, books }
}

function mountWalls(opts: ConstructorParameters<typeof OrderflowChartEngine>[0] = {}) {
  const made = mount(opts)
  const { bars, books } = wallScenario()
  made.engine.setBars(bars, TICK)
  bars.forEach((b, i) => made.engine.pushBookSample(books[i], b.time))
  made.engine.setLast(100.02)
  pumpFrame()
  return { ...made, bars }
}

const wallLabels = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText' && c.font === WALL_SIGNAL_FONT && String(c.args[0]).startsWith('W '))
const glyphs = (calls: Call[], glyph: string) => calls.filter((c) => c.fn === 'fillText' && c.font === WALL_GLYPH_FONT && c.args[0] === glyph)
const wallLines = (calls: Call[]) => calls.filter((c) => c.fn === 'stroke' && c.lineWidth === 2 && c.strokeStyle === 'rgba(255, 255, 255, 0.9)')

describe('Wall Signals（墙 / pulled / iceberg）', () => {
  it('默认关：不画任何墙标 / 字形', () => {
    const { engine, calls } = mountWalls()
    expect(wallLabels(calls)).toHaveLength(0)
    expect(glyphs(calls, PULLED_GLYPH)).toHaveLength(0)
    expect(glyphs(calls, ICEBERG_GLYPH)).toHaveLength(0)
    engine.detach()
  })

  it('开 + 阈值 100K：两段墙各标 `W 500.xK`（5000 × 档价）+ 2px 白竖线（贴串末列格右缘）、1 个灰 × pulled（第 3 列）、1 个蓝 ↻ iceberg（第 8 列）', () => {
    const { engine, calls, bars } = mountWalls({ showWallSignals: true, wallMinNotional: 100_000 })
    const labels = wallLabels(calls)
    // 档价 = pushBookSample 按引擎 tick 归一后的键（round(p / tick) × tick），名义价值 = 均量 5000 × 该键
    const tick = deriveTick(bars, TICK, TICK)
    const want = wallLabel(5000 * Math.round(100.01 / tick) * tick)
    expect(want).toMatch(/^W 500\.\dK$/)
    expect(labels.map((l) => l.args[0])).toEqual([want, want])
    const xAt = (i: number) => PLOT_W - (9 - i) * 80
    // 串末列 = 第 2 根 / 第 6 根：竖线 x = 该 bar 右缘，标签在线右 4px
    expect(labels.map((l) => l.args[1])).toEqual([xAt(2) + 80 + 4, xAt(6) + 80 + 4])
    expect(labels.every((l) => l.fillStyle === '#FFFFFF' && l.textAlign === 'left')).toBe(true)
    expect(wallLines(calls)).toHaveLength(2)
    const lineXs = calls.filter((c) => c.fn === 'moveTo' && c.lineWidth === 2 && c.strokeStyle === 'rgba(255, 255, 255, 0.9)').map((c) => c.args[0])
    expect(lineXs).toEqual([xAt(2) + 80, xAt(6) + 80])
    const pulled = glyphs(calls, PULLED_GLYPH)
    expect(pulled).toHaveLength(1)
    expect(pulled[0]).toMatchObject({ fillStyle: PULLED_COLOR, textAlign: 'center' })
    expect(pulled[0].args[1]).toBe(xAt(3) + 40)
    const iceberg = glyphs(calls, ICEBERG_GLYPH)
    expect(iceberg).toHaveLength(1)
    expect(iceberg[0]).toMatchObject({ fillStyle: ICEBERG_COLOR, textAlign: 'center' })
    expect(iceberg[0].args[1]).toBe(xAt(8) + 40)
    // 墙、× 与 ↻ 同一价位（100.01）→ 同一行中心 y
    const ys = new Set([...labels, ...pulled, ...iceberg].map((c) => c.args[2]))
    expect(ys.size).toBe(1)
    engine.detach()
  })

  it('wallMinNotional 0 = 自动 p90：本场景 7/9 列有 500K 档 → 阈值落在 500K，墙照样标；阈值抬到 1M → 无', () => {
    const auto = mountWalls({ showWallSignals: true })
    expect(wallLabels(auto.calls)).toHaveLength(2)
    expect(glyphs(auto.calls, ICEBERG_GLYPH)).toHaveLength(1)
    auto.engine.detach()
    const high = mountWalls({ showWallSignals: true, wallMinNotional: 1_000_000 })
    expect(wallLabels(high.calls)).toHaveLength(0)
    expect(glyphs(high.calls, PULLED_GLYPH)).toHaveLength(0)
    high.engine.detach()
  })

  it('setOptions 运行期开关；标记不依赖 pushWalls；关掉热图层（showHeatmap=false）仍按列检测', () => {
    const { engine, calls } = mountWalls({ showHeatmap: false })
    expect(wallLabels(calls)).toHaveLength(0)
    engine.setOptions({ showWallSignals: true, wallMinNotional: 100_000 })
    let mark = calls.length
    pumpFrame()
    expect(wallLabels(calls.slice(mark))).toHaveLength(2)
    engine.setOptions({ showWallSignals: false })
    mark = calls.length
    pumpFrame()
    expect(wallLabels(calls.slice(mark))).toHaveLength(0)
    engine.detach()
  })
})

/* ---------- Depth Profile ---------- */

const BOOK: OrderBook = { bids: [[100.01, 100], [100.0, 50]], asks: [[100.03, 80], [100.04, 40]] }

function mountProfile(opts: ConstructorParameters<typeof OrderflowChartEngine>[0] = {}, book: OrderBook = BOOK) {
  const made = mount(opts)
  const bars = [0, 1, 2, 3].map((i) => rangeBar(T0 + i * 60, 100.0, 100.04))
  made.engine.setBars(bars, TICK)
  for (const b of bars) made.engine.pushBookSample(book, b.time)
  made.engine.setLast(100.02)
  pumpFrame()
  return made
}

/** profile 条 = 右缘贴齐（x + w = plotW）的 rgba(up/down, α) fillRect（热力光栅在离屏 recorder，不混入） */
const profileBars = (calls: Call[]) =>
  calls.filter((c) => c.fn === 'fillRect' && /^rgba\((38, 166, 154|239, 83, 80), /.test(c.fillStyle) && Math.abs((c.args[0] as number) + (c.args[2] as number) - PLOT_W) < 1e-6)
/** rgba 的 alpha，取 4 位小数（0.32 × 0.45 / 0.32 × 1.8 的浮点尾数不进断言） */
const alphaOf = (c: Call) => Math.round(Number(/, ([\d.]+)\)$/.exec(c.fillStyle)![1]) * 1e4) / 1e4
const widths = (bars: Call[]) => new Set(bars.map((b) => b.args[2] as number))

describe('Depth Profile（三种源的条长 / 亮度 / 长度）', () => {
  const W100 = PLOT_W * DEPTH_PROFILE_BASE_RATIO // 75.24

  it('默认关；heatmap 源 = 可见列聚合：bid 累计 100→150（现价下）/ ask 80→120（现价上），最长条 = plotW × 9%，alpha 0.32', () => {
    const off = mountProfile()
    expect(profileBars(off.calls)).toHaveLength(0)
    off.engine.detach()

    const { engine, calls } = mountProfile({ showDepthProfile: true })
    const bars = profileBars(calls)
    expect(bars.length).toBeGreaterThan(0)
    const bid = bars.filter((b) => b.fillStyle.startsWith('rgba(38, 166, 154'))
    const ask = bars.filter((b) => b.fillStyle.startsWith('rgba(239, 83, 80'))
    // 归一化分母 = 150：bid 台阶 100/150、150/150；ask 台阶 80/150、120/150
    expect([...widths(bid)].sort((a, b) => a - b)).toEqual([Math.round((100 / 150) * W100), Math.round(W100)])
    expect([...widths(ask)].sort((a, b) => a - b)).toEqual([Math.round((80 / 150) * W100), Math.round((120 / 150) * W100)])
    expect(bars.every((b) => alphaOf(b) === 0.32)).toBe(true)
    // 行高 8 → 条高 7.5；bid 在现价行以下（y 更大）、ask 在上
    expect(bars.every((b) => b.args[3] === 7.5)).toBe(true)
    expect(Math.min(...bid.map((b) => b.args[1] as number))).toBeGreaterThan(Math.max(...ask.map((b) => b.args[1] as number)))
    engine.detach()
  })

  it('live 源：setHeatmapProfileLiveDepth（[price,size,isAsk]）优先 → 条长按实时深度（bid 200 满长 / ask 20 短）；空数组回退到最近簿', () => {
    const { engine, calls } = mountProfile({ showDepthProfile: true, depthProfileSource: 'live' })
    // 未显式喂入 → 最近 pushBookSample 的簿 = BOOK（与 heatmap 源同形）
    expect(widths(profileBars(calls)).has(Math.round(W100))).toBe(true)
    engine.setHeatmapProfileLiveDepth([100.01, 200, 0, 100.03, 20, 1])
    let mark = calls.length
    pumpFrame()
    const live = profileBars(calls.slice(mark))
    expect([...widths(live)].sort((a, b) => a - b)).toEqual([Math.round((20 / 200) * W100), Math.round(W100)])
    engine.setHeatmapProfileLiveDepth([])
    mark = calls.length
    pumpFrame()
    expect(widths(profileBars(calls.slice(mark))).size).toBe(4) // 回到簿的四级台阶
    engine.detach()
  })

  it('both 源：淡显聚合（alpha × 0.45）+ live（全 alpha）两组条，共用归一化分母', () => {
    const { engine, calls } = mountProfile({ showDepthProfile: true, depthProfileSource: 'both' })
    engine.setHeatmapProfileLiveDepth([100.01, 300, 0])
    const mark = calls.length
    pumpFrame()
    const bars = profileBars(calls.slice(mark))
    const alphas = new Set(bars.map(alphaOf))
    expect(alphas).toEqual(new Set([0.144, 0.32]))
    // 分母 = max(聚合 150, live 300) = 300：live bid 满长；聚合 bid 最长 = 150/300
    const dim = bars.filter((b) => alphaOf(b) === 0.144)
    const full = bars.filter((b) => alphaOf(b) === 0.32)
    expect(Math.max(...full.map((b) => b.args[2] as number))).toBe(Math.round(W100))
    expect(Math.max(...dim.map((b) => b.args[2] as number))).toBe(Math.round(W100 / 2))
    engine.detach()
  })

  it('亮度五档乘 alpha（dim 0.192 / vivid 0.576）；长度 200% → 最长条 18% plotW；30% → 2.7%；非法值钳位', () => {
    const { engine, calls } = mountProfile({ showDepthProfile: true, depthProfileBrightness: 'dim' })
    expect(profileBars(calls).every((b) => alphaOf(b) === 0.192)).toBe(true)
    engine.setOptions({ depthProfileBrightness: 'vivid', depthProfileLength: 200 })
    let mark = calls.length
    pumpFrame()
    let bars = profileBars(calls.slice(mark))
    expect(bars.every((b) => alphaOf(b) === 0.576)).toBe(true)
    expect(Math.max(...bars.map((b) => b.args[2] as number))).toBe(Math.round(PLOT_W * 0.18))
    engine.setOptions({ depthProfileLength: 5, depthProfileBrightness: 'neon' as 'dim' })
    mark = calls.length
    pumpFrame()
    bars = profileBars(calls.slice(mark))
    expect(Math.max(...bars.map((b) => b.args[2] as number))).toBe(Math.round(PLOT_W * 0.027))
    expect(bars.every((b) => alphaOf(b) === 0.576)).toBe(true) // 非法亮度忽略，保留 vivid
    engine.detach()
  })
})

/* ---------- Magnifier ---------- */

const magnifierTexts = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText' && c.font === TOOLTIP_FONT && String(c.args[0]).startsWith('Price: ')).map((c) => String(c.args[0]))

/** 沿指针 x 列自上而下扫描，收集出现过的 Magnifier 文案（避免手算行号） */
function scanMagnifier(made: ReturnType<typeof mount>, x: number): Set<string> {
  const out = new Set<string>()
  for (let y = 0; y < PLOT_H; y += 2) {
    made.calls.length = 0
    made.listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y } as unknown as Event)
    pumpFrame()
    for (const s of magnifierTexts(made.calls)) out.add(s)
  }
  return out
}

describe('Magnifier（悬停热图格 tooltip）', () => {
  it('默认开：悬停有挂单的格 → 恰好 `Price: <fmt 价> | Time: HH:MM | Depth: 270`（该列该行主导档，均值量，coin）；空格不画', () => {
    const made = mount()
    const bars = [0, 1, 2, 3].map((i) => rangeBar(T0 + i * 60, 100.0, 100.04))
    made.engine.setBars(bars, TICK)
    for (const b of bars) {
      made.engine.pushBookSample({ bids: [[100.01, 100]], asks: [[100.03, 300]] }, b.time)
      made.engine.pushBookSample({ bids: [[100.01, 100]], asks: [[100.03, 240]] }, b.time) // 均值 270
    }
    made.engine.setLast(100.02)
    pumpFrame()
    // 价格位数跟引擎 tick（deriveTick 取相邻档最小价差，与 bar tooltip / 价格轴同口径）
    const tick = deriveTick(bars, TICK, TICK)
    const found = scanMagnifier(made, 796) // 最后一根 bar
    expect(found).toEqual(new Set([`Price: ${fmt(100.03, tick)} | Time: ${hhmm(bars[3].time)} | Depth: 270`, `Price: ${fmt(100.01, tick)} | Time: ${hhmm(bars[3].time)} | Depth: 100`]))
    // 无热图数据的 x（bar 左侧空白）→ 无 Magnifier
    expect(scanMagnifier(made, 100).size).toBe(0)
    made.engine.detach()
  })

  it('heatmapDepthUnit 作 Depth 后缀；showHeatmapMagnifier=false 关闭；bar tooltip 仍照常', () => {
    const made = mount({ heatmapDepthUnit: 'BTC' })
    const bars = [0, 1, 2, 3].map((i) => rangeBar(T0 + i * 60, 100.0, 100.04))
    made.engine.setBars(bars, TICK)
    for (const b of bars) made.engine.pushBookSample({ bids: [], asks: [[100.03, 250]] }, b.time)
    made.engine.setLast(100.02)
    pumpFrame()
    const tick = deriveTick(bars, TICK, TICK)
    expect(scanMagnifier(made, 796)).toEqual(new Set([`Price: ${fmt(100.03, tick)} | Time: ${hhmm(bars[3].time)} | Depth: 250 BTC`]))
    made.engine.setOptions({ showHeatmapMagnifier: false })
    expect(scanMagnifier(made, 796).size).toBe(0)
    expect(made.calls.some((c) => c.fn === 'fillText' && String(c.args[0]).startsWith('Bar #'))).toBe(true)
    made.engine.detach()
  })
})

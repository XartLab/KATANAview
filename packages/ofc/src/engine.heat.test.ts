// engine.heat.test.ts —— 订单簿热图（CERE-334）引擎级无头回归：八套色带取色、Charting Library 兼容别名、
// 手动强度区间、格子标量（阈值 / 墙格白字 / 开关）、ATAS DOM Levels 大单标数、2D 光栅坐标原点。
// 与 engine.render.test.ts 同款记录型 Canvas2D 替身：热力光栅落在离屏 recorder，标量/大单标数落在主 ctx。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { fmtNotional } from './paint'
import { HEAT_LABEL_COLOR, HEAT_LABEL_FONT, HEAT_RAMP_LUTS, HEAT_WALL_LABEL_COLOR, heatLutHex } from './render/heat-lut'
import type { FootprintBar, OrderBook } from './types'

type Call = { fn: string; args: unknown[]; fillStyle?: string; globalAlpha?: number; font?: string; textAlign?: string; strokeStyle?: string }

function makeRecorder() {
  const calls: Call[] = []
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args })
    }
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 0,
    globalAlpha: 1,
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    drawImage: rec('drawImage'),
    fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle, globalAlpha: ctx.globalAlpha }),
    strokeRect: rec('strokeRect'),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, font: ctx.font, textAlign: ctx.textAlign }),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: (...args: unknown[]) => calls.push({ fn: 'stroke', args, strokeStyle: ctx.strokeStyle }),
    fill: rec('fill'),
    arc: rec('arc'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  return { ctx, calls }
}

function makeCanvas(clientWidth: number, clientHeight: number) {
  const { ctx, calls } = makeRecorder()
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: '' },
    getContext: () => ctx,
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
  }
  return { canvas, calls }
}

let pending: FrameRequestCallback | null = null
let offscreens: { calls: Call[] }[] = []

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  offscreens = []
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
      const { ctx, calls } = makeRecorder()
      offscreens.push({ calls })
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

function makeBars(n: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  for (let i = 0; i < n; i++) {
    const base = 100 + i * 0.02
    const levels = [0, 1, 2, 3, 4].map((k) => ({ price: Number((base + k * TICK).toFixed(4)), bidVolume: 10 + k, askVolume: 12 + k }))
    bars.push({
      time: T0 + i * 60,
      open: levels[1].price,
      high: levels[4].price,
      low: levels[0].price,
      close: levels[3].price,
      levels,
      totalVolume: 120,
      delta: 10,
      bidVolume: 60,
      askVolume: 70,
      pocPrice: levels[2].price,
      pocVolume: 26,
    })
  }
  return bars
}

/** bid 档 100·k @ mid−k·tick，ask 档 90·k @ mid+k·tick（k=1..4）——同价位只有一侧，峰值 = bid 400 */
function makeBook(mid: number): OrderBook {
  const bids: [number, number][] = []
  const asks: [number, number][] = []
  for (let k = 1; k <= 4; k++) {
    bids.push([Number((mid - k * TICK).toFixed(4)), 100 * k])
    asks.push([Number((mid + k * TICK).toFixed(4)), 90 * k])
  }
  return { bids, asks }
}

const heatFills = (calls: Call[]) => calls.filter((c) => c.fn === 'fillRect' && typeof c.globalAlpha === 'number' && c.globalAlpha !== 1)
const offscreenFills = () => heatFills(offscreens.flatMap((o) => o.calls))
/** 格子标量：10px 等宽 + 居中 + #B8BEC8/#FFFFFF（价格轴/时间轴同为 10px 等宽但用 theme.text，且轴文字不居中或色不同） */
const heatLabels = (calls: Call[]) =>
  calls.filter(
    (c) =>
      c.fn === 'fillText' &&
      c.font === HEAT_LABEL_FONT &&
      c.textAlign === 'center' &&
      (c.fillStyle === HEAT_LABEL_COLOR || c.fillStyle === HEAT_WALL_LABEL_COLOR),
  )

/** 900 宽 × 高 h：plotH = h − 20（时间轴），行高 = plotH / 60；barW 80 ≥ 28 */
function mountWithBook(opts: ConstructorParameters<typeof OrderflowChartEngine>[0], h = 500, n = 8) {
  const { canvas, calls } = makeCanvas(900, h)
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(canvas as unknown as HTMLCanvasElement)
  const bars = makeBars(n)
  engine.setBars(bars, TICK)
  for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
  engine.setLast(bars[n - 1].close)
  pumpFrame()
  return { engine, calls, bars }
}

describe('八套色带取色（2D 回退）', () => {
  it('默认 viridis：每格一次 fillRect，颜色全部来自 viridis LUT，不再是 theme up/down', () => {
    const { engine } = mountWithBook({})
    const fills = offscreenFills()
    expect(fills.length).toBeGreaterThan(0)
    const lutHexes = new Set<string>()
    for (let i = 0; i < 256; i++) lutHexes.add(heatLutHex(HEAT_RAMP_LUTS.viridis, i / 255))
    for (const f of fills) expect(lutHexes.has(String(f.fillStyle)), String(f.fillStyle)).toBe(true)
    const styles = new Set(fills.map((f) => f.fillStyle))
    expect(styles.has('#26a69a')).toBe(false)
    expect(styles.has('#ef5350')).toBe(false)
    expect(styles.size).toBeGreaterThan(1) // 强度不同 → 颜色不同（不是单色 + alpha）
    engine.detach()
  })

  it('每套色带都能选中并落笔；thermal 最热格 = 白（#ffffff）', () => {
    for (const ramp of ['thermal', 'ocean', 'plasma', 'inferno', 'cyanFire', 'greenGlow', 'magma'] as const) {
      offscreens = []
      const { engine } = mountWithBook({ heatmapColorScheme: ramp })
      const fills = offscreenFills()
      expect(fills.length, ramp).toBeGreaterThan(0)
      const lut = HEAT_RAMP_LUTS[ramp]
      const lutHexes = new Set<string>()
      for (let i = 0; i < 256; i++) lutHexes.add(heatLutHex(lut, i / 255))
      for (const f of fills) expect(lutHexes.has(String(f.fillStyle)), `${ramp} ${f.fillStyle}`).toBe(true)
      if (ramp === 'thermal') expect(fills.some((f) => f.fillStyle === '#ffffff')).toBe(true) // p95 归一 → 峰值格强度 1
      engine.detach()
    }
  })

  it('Charting Library 别名：setOptions({heatmapColorScheme: "red-green"}) → rg（bid=up / ask=down）', () => {
    const { engine } = mountWithBook({})
    engine.setOptions({ heatmapColorScheme: 'red-green' as 'rg' })
    pumpFrame()
    const styles = new Set(offscreenFills().map((f) => f.fillStyle))
    expect(styles.has('#26a69a')).toBe(true)
    expect(styles.has('#ef5350')).toBe(true)
    // 未知值忽略、保留现值
    engine.setOptions({ heatmapColorScheme: 'rainbow' as 'rg' })
    const before = offscreenFills().length
    pumpFrame()
    expect(offscreenFills().length).toBe(before) // 光栅键未变 → 不重建
    engine.detach()
  })

  it('2D 光栅内坐标从 0 起：可见 bar 不铺满绘图区时格子仍落在光栅宽度内（旧实现按主画布 x 写入会整体溢出）', () => {
    const { engine } = mountWithBook({}) // 8 × 80 = 640 < plotW 836 → 光栅 x0 = 196
    const fills = offscreenFills()
    expect(fills.length).toBeGreaterThan(0)
    for (const f of fills) {
      const x = f.args[0] as number
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + 80).toBeLessThanOrEqual(640 + 1e-6)
    }
    engine.detach()
  })
})

describe('强度范围', () => {
  it("'auto' 默认自适应 p95：最新列峰值格 alpha = alphaMax；手动 {min,max} 放大区间后全部变淡、抬高 min 后低档不画", () => {
    const { engine } = mountWithBook({})
    const autoFills = offscreenFills()
    const maxAlpha = Math.max(...autoFills.map((f) => f.globalAlpha as number))
    expect(maxAlpha).toBeCloseTo(0.78, 6)

    // 离屏光栅 canvas 只创建一次（缓存），后续重建追加到同一 recorder：按水位切片看增量
    let mark = offscreenFills().length
    engine.setOptions({ heatmapRange: { min: 0, max: 100_000 } })
    pumpFrame()
    const wide = offscreenFills().slice(mark)
    expect(wide.length).toBe(autoFills.length)
    expect(Math.max(...wide.map((f) => f.globalAlpha as number))).toBeLessThan(0.2)

    mark = offscreenFills().length
    engine.setOptions({ heatmapRange: { min: 250, max: 400 } }) // 100/200 两档 ≤ min → 不画
    pumpFrame()
    const floored = offscreenFills().length - mark
    expect(floored).toBeGreaterThan(0)
    expect(floored).toBeLessThan(autoFills.length)

    engine.setOptions({ heatmapRange: { min: 10, max: 5 } }) // 非法区间忽略
    mark = offscreenFills().length
    pumpFrame()
    expect(offscreenFills().length).toBe(mark)

    engine.setOptions({ heatmapRange: 'auto' })
    pumpFrame()
    expect(Math.max(...offscreenFills().slice(mark).map((f) => f.globalAlpha as number))).toBeCloseTo(0.78, 6)
    engine.detach()
  })
})

describe('格子标量（PRD orderbook-heatmap.md §1 / §4）', () => {
  it('行高 < 12px（500 高 → 8px）不标量；行高 ≥ 12px（760 高 → 12.3px）标 fmtNotional（10px 等宽 #B8BEC8），墙格白字', () => {
    const small = mountWithBook({}, 500)
    expect(heatLabels(small.calls)).toHaveLength(0)
    small.engine.detach()

    const big = mountWithBook({}, 760)
    const labels = heatLabels(big.calls)
    expect(labels.length).toBeGreaterThan(0)
    expect(labels.every((l) => l.textAlign === 'center')).toBe(true)
    const texts = new Set(labels.map((l) => String(l.args[0])))
    // bid 400 @ ~100.x → 名义价值 ≈ 40.0K；bid 100 → 10.0K
    expect([...texts].some((t) => t.startsWith('40.'))).toBe(true)
    expect([...texts].some((t) => t.startsWith('10.'))).toBe(true)
    const colors = new Set(labels.map((l) => l.fillStyle))
    expect(colors.has(HEAT_LABEL_COLOR)).toBe(true)
    expect(colors.has(HEAT_WALL_LABEL_COLOR)).toBe(true)
    // 白字 = 峰值格（≥ p90）：文本都是 40.xK
    for (const l of labels) if (l.fillStyle === HEAT_WALL_LABEL_COLOR) expect(String(l.args[0]).startsWith('40.')).toBe(true)
    big.engine.detach()
  })

  it('格宽 < 28px（barW 22）不标量；heatmapLabels=false 关掉；volumeUnit=coin 写原始量', () => {
    const narrow = mountWithBook({ barWidthDefault: 22 }, 760)
    expect(heatLabels(narrow.calls)).toHaveLength(0)
    narrow.engine.detach()

    const off = mountWithBook({ heatmapLabels: false }, 760)
    expect(heatLabels(off.calls)).toHaveLength(0)
    off.engine.setOptions({ heatmapLabels: true })
    pumpFrame()
    expect(heatLabels(off.calls).length).toBeGreaterThan(0)
    off.engine.detach()

    const coin = mountWithBook({ volumeUnit: 'coin' }, 760)
    const texts = new Set(heatLabels(coin.calls).map((l) => String(l.args[0])))
    expect(texts.has('400.00')).toBe(true)
    coin.engine.detach()
  })
})

describe('ATAS DOM Levels 大单标数', () => {
  const bigLabels = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText' && c.font === '9px ui-monospace, monospace' && /K$|M$/.test(String(c.args[0])))

  it('默认 0 = 关；阈值 35K → 每列峰值（bid 400 × ~100 ≈ 40K）右缘标数值 + 短横；阈值 50K → 无', () => {
    const off = mountWithBook({})
    expect(bigLabels(off.calls)).toHaveLength(0)
    off.engine.detach()

    const on = mountWithBook({ bigOrderLabelMinNotional: 35_000 })
    const labels = bigLabels(on.calls)
    expect(labels).toHaveLength(8) // 8 列各一个峰值
    const bars = on.bars
    for (let i = 0; i < 8; i++) {
      const want = fmtNotional(400 * Number((bars[i].close - 4 * TICK).toFixed(4)))
      expect(labels.some((l) => String(l.args[0]) === want), want).toBe(true)
    }
    // 每个标数配一段 accent 短横（stroke）
    const dashes = on.calls.filter((c) => c.fn === 'stroke' && String(c.strokeStyle).startsWith('rgba(224, 184, 76'))
    expect(dashes.length).toBeGreaterThanOrEqual(8)
    on.engine.setOptions({ bigOrderLabelMinNotional: 50_000 })
    const mark = on.calls.length
    pumpFrame()
    expect(bigLabels(on.calls.slice(mark))).toHaveLength(0)
    on.engine.detach()
  })

  it('不依赖 pushWalls：未喂墙数据也标；标数不影响热力光栅', () => {
    const { engine, calls } = mountWithBook({ bigOrderLabelMinNotional: 1 })
    expect(bigLabels(calls).length).toBe(8)
    expect(offscreenFills().length).toBeGreaterThan(0)
    engine.detach()
  })
})

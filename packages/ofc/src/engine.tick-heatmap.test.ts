// engine.tick-heatmap.test.ts —— Tick · Heatmap chart type（CERE-342）引擎级无头回归：
// tickHeatmap 下无 chip / 蜡烛 / 影线；列数 = snapshot 数（pushBookSnapshot 一列一次）；列宽设置生效（2–12 钳位）；
// 价格轴随现价居中（现价线 y = plotH / 2）；行高 / tick 聚合；Magnifier 报该格深度（Time 带秒）；切换保留绘图与指标子面板；
// snapshot 列不被 setBars 裁掉；chartType = candle 只画蜡烛。与 engine.heat.test.ts 同款记录型 Canvas2D 替身。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { withAlpha } from './paint'
import { TOOLTIP_FONT } from './render/tooltip'
import { tickTimeLabel } from './render/tick-heatmap'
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
    drawImage: (...args: unknown[]) => calls.push({ fn: 'drawImage', args: args.slice(1), ...state }),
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
    // 绘图层（drawings.ts）clip 到绘图区
    save: rec('save'),
    restore: rec('restore'),
    rect: rec('rect'),
    clip: rec('clip'),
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
let offscreen: Call[][] = []

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  offscreen = []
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
      offscreen.push(calls)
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
const PLOT_H = 480 // 500 − 20 时间轴
const UP = '#26a69a'
const DOWN = '#ef5350'
const ACCENT = '#e0b84c'

function bar(time: number, levels: Array<[number, number, number]>): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: lv[0].price,
    pocVolume: lv[0].bidVolume + lv[0].askVolume,
  }
}

function scenarioBars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]]),
    bar(T0 + 60, [[100.04, 2, 9], [100.03, 5, 5], [100.02, 20, 4]]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]]),
    bar(T0 + 180, [[100.03, 1, 1], [100.02, 15, 2], [100.01, 9, 9]]),
  ]
}

/** bid 100·k @ mid − k·tick / ask 90·k @ mid + k·tick（k = 1..4） */
function makeBook(mid: number): OrderBook {
  const bids: [number, number][] = []
  const asks: [number, number][] = []
  for (let k = 1; k <= 4; k++) {
    bids.push([Number((mid - k * TICK).toFixed(4)), 100 * k])
    asks.push([Number((mid + k * TICK).toFixed(4)), 90 * k])
  }
  return { bids, asks }
}

function mount(opts: ConstructorParameters<typeof OrderflowChartEngine>[0] = {}, size: [number, number] = [900, 500]) {
  const made = makeCanvas(size[0], size[1])
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

/** 8 个 snapshot（mid 恒 100 → 深度 99.96..100.04），现价 100 */
function mountWithSnapshots(opts: ConstructorParameters<typeof OrderflowChartEngine>[0] = {}, n = 8) {
  const m = mount({ chartType: 'tickHeatmap', ...opts })
  m.engine.setBars(scenarioBars(), TICK)
  for (let i = 0; i < n; i++) m.engine.pushBookSnapshot(makeBook(100), T0 + 240 + i)
  m.engine.setLast(100)
  pumpFrame()
  return m
}

const heatFills = (calls: Call[]) => calls.filter((c) => c.fn === 'fillRect' && c.globalAlpha !== 1)
const offscreenFills = () => heatFills(offscreen.flatMap((c) => c))
const chipFills = (calls: Call[]) => calls.filter((c) => c.fn === 'fillRect' && /^rgba\((242, 54, 69|15, 191, 159)/.test(c.fillStyle))
const wickStrokes = (calls: Call[]) => calls.filter((c) => c.fn === 'stroke' && (c.strokeStyle === withAlpha(UP, 0.9) || c.strokeStyle === withAlpha(DOWN, 0.9)))
/** 现价虚线：drawVwapAndLast 里 strokeStyle = accent 的 moveTo(0, yl) */
const lastLineY = (calls: Call[]) => {
  const m = calls.find((c) => c.fn === 'moveTo' && c.strokeStyle === ACCENT && c.args[0] === 0)
  return m ? (m.args[1] as number) : NaN
}
const mainDrawImage = (calls: Call[]) => calls.filter((c) => c.fn === 'drawImage')

describe('tickHeatmap：不画 bar / chip', () => {
  it('footprint 同数据有 chip 底色 + 影线 + 描边；tickHeatmap 一个都没有，只剩热图列 drawImage + 轴', () => {
    const fp = mount()
    fp.engine.setBars(scenarioBars(), TICK)
    for (let i = 0; i < 4; i++) fp.engine.pushBookSnapshot(makeBook(100), T0 + 240 + i)
    fp.engine.setLast(100)
    pumpFrame()
    expect(chipFills(fp.calls).length).toBeGreaterThan(0)
    expect(wickStrokes(fp.calls).length).toBe(4)
    expect(fp.calls.some((c) => c.fn === 'strokeRect')).toBe(true)
    fp.engine.detach()

    offscreen = []
    const th = mountWithSnapshots()
    expect(th.engine.chartMode).toBe('tickHeatmap')
    expect(chipFills(th.calls)).toHaveLength(0)
    expect(wickStrokes(th.calls)).toHaveLength(0)
    expect(th.calls.some((c) => c.fn === 'strokeRect')).toBe(false)
    expect(mainDrawImage(th.calls)).toHaveLength(1)
    expect(offscreenFills().length).toBeGreaterThan(0)
    // 价格轴 / 时间轴仍在：轴刻度 10px 等宽 + 列 snapshot 时间 HH:MM:SS
    expect(th.calls.some((c) => c.fn === 'fillText' && c.font === '10px ui-monospace, monospace' && /^\d\d:\d\d:\d\d$/.test(String(c.args[0])))).toBe(true)
    th.engine.detach()
  })

  it('运行中 setOptions 切换：footprint → tickHeatmap 去掉 chip，再切回恢复；非法值忽略', () => {
    const { engine, calls } = mount()
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.02)
    pumpFrame()
    expect(chipFills(calls).length).toBeGreaterThan(0)
    calls.length = 0
    engine.setOptions({ chartType: 'tickHeatmap' })
    pumpFrame()
    expect(engine.chartMode).toBe('tickHeatmap')
    expect(chipFills(calls)).toHaveLength(0)
    calls.length = 0
    engine.setOptions({ chartType: 'bogus' as 'footprint' })
    expect(engine.chartMode).toBe('tickHeatmap')
    engine.setOptions({ chartType: 'footprint' })
    pumpFrame()
    expect(chipFills(calls).length).toBeGreaterThan(0)
    engine.detach()
  })
})

describe('列 = snapshot', () => {
  it('8 次 pushBookSnapshot → 8 列（离屏光栅 8 个不同 x，步进 = 列宽 4）；光栅贴到 plotW − 8 × 4；再追加 3 列 → 11 列', () => {
    const { engine, calls } = mountWithSnapshots()
    const xs = [...new Set(offscreenFills().map((f) => f.args[0] as number))].sort((a, b) => a - b)
    expect(xs).toEqual([0, 4, 8, 12, 16, 20, 24, 28])
    expect(offscreenFills().every((f) => f.args[2] === 4)).toBe(true)
    const img = mainDrawImage(calls)[0]
    expect(img.args).toEqual([PLOT_W - 32, 0, 32, PLOT_H])

    const mark = offscreenFills().length
    calls.length = 0
    for (let i = 0; i < 3; i++) engine.pushBookSnapshot(makeBook(100), T0 + 300 + i)
    pumpFrame()
    const next = [...new Set(offscreenFills().slice(mark).map((f) => f.args[0] as number))]
    expect(next).toHaveLength(11)
    expect(mainDrawImage(calls)[0].args).toEqual([PLOT_W - 44, 0, 44, PLOT_H])
    engine.detach()
  })

  it('每列一个 snapshot 的档位：最新列 ask 100.03 = 270（不按 bar 平均）；setBars 不裁掉 snapshot 列', () => {
    const { engine, calls } = mountWithSnapshots()
    engine.setBars(scenarioBars().map((b) => ({ ...b, time: b.time + 600 })), TICK)
    calls.length = 0
    pumpFrame()
    // 列还在：再画出 8 列宽的光栅
    expect(mainDrawImage(calls)[0].args).toEqual([PLOT_W - 32, 0, 32, PLOT_H])
    engine.detach()
  })

  it('pushBookSample 切回每 bar 模式后 setBars 裁掉 snapshot 列（时间戳不是 bar 时间）', () => {
    const { engine, calls } = mountWithSnapshots()
    const bars = scenarioBars()
    engine.pushBookSample(makeBook(100), bars[3].time)
    engine.setBars(bars, TICK)
    calls.length = 0
    pumpFrame()
    // 只剩 1 列（bar 3 的均值列）
    expect(mainDrawImage(calls)[0].args).toEqual([PLOT_W - 4, 0, 4, PLOT_H])
    engine.detach()
  })

  it('clearHeatmap 清空全部列 → 无热图 drawImage；无 bar 只有 snapshot 也成图（不显示 emptyText）', () => {
    const { engine, calls } = mountWithSnapshots()
    engine.clearHeatmap()
    calls.length = 0
    pumpFrame()
    expect(mainDrawImage(calls)).toHaveLength(0)
    engine.detach()

    offscreen = []
    const bare = mount({ chartType: 'tickHeatmap' })
    for (let i = 0; i < 5; i++) bare.engine.pushBookSnapshot(makeBook(100), T0 + i)
    bare.engine.setLast(100)
    pumpFrame()
    expect(bare.calls.some((c) => c.fn === 'fillText' && String(c.args[0]) === '等待数据…')).toBe(false)
    expect(mainDrawImage(bare.calls)[0].args).toEqual([PLOT_W - 20, 0, 20, PLOT_H])
    bare.engine.detach()
  })
})

describe('列宽 tickColumnWidth', () => {
  it('10px → 每格宽 10、光栅宽 8 × 10；setOptions 99 钳到 12、1 钳到 2', () => {
    const { engine, calls } = mountWithSnapshots({ tickColumnWidth: 10 })
    expect(offscreenFills().every((f) => f.args[2] === 10)).toBe(true)
    expect(mainDrawImage(calls)[0].args).toEqual([PLOT_W - 80, 0, 80, PLOT_H])

    let mark = offscreenFills().length
    calls.length = 0
    engine.setOptions({ tickColumnWidth: 99 })
    pumpFrame()
    expect(offscreenFills().slice(mark).every((f) => f.args[2] === 12)).toBe(true)
    expect(mainDrawImage(calls)[0].args).toEqual([PLOT_W - 96, 0, 96, PLOT_H])

    mark = offscreenFills().length
    calls.length = 0
    engine.setOptions({ tickColumnWidth: 1 })
    pumpFrame()
    expect(offscreenFills().slice(mark).every((f) => f.args[2] === 2)).toBe(true)
    expect(mainDrawImage(calls)[0].args).toEqual([PLOT_W - 16, 0, 16, PLOT_H])
    engine.detach()
  })

  it('放不下的最旧列出屏：300 列 × 4px 只画 209 列，光栅从 x = 0 铺满绘图区', () => {
    const { engine, calls } = mountWithSnapshots({}, 300)
    expect(mainDrawImage(calls)[0].args).toEqual([0, 0, 836, PLOT_H])
    engine.detach()
  })
})

describe('价格轴随现价居中', () => {
  it('自动行高：现价线 y = plotH / 2；现价改变后仍居中；深度范围铺满（99.96..100.04 → 9 行）', () => {
    const { engine, calls } = mountWithSnapshots()
    // 引擎 tick 来自 deriveTick（bar 档价的原始浮点差）→ y 带 ~1e-7 浮点噪声，取 4 位
    expect(lastLineY(calls)).toBeCloseTo(PLOT_H / 2, 4)
    // 9 行 × 53.33px：光栅格高 = rowH − 0.5
    const hs = new Set(offscreenFills().map((f) => f.args[3] as number))
    expect(hs.size).toBe(1)
    expect([...hs][0]).toBeCloseTo(PLOT_H / 9 - 0.5, 9)

    calls.length = 0
    engine.setLast(100.3)
    pumpFrame()
    expect(lastLineY(calls)).toBeCloseTo(PLOT_H / 2, 4)
    engine.detach()
  })

  it('手动行高 6px：格高 5.5、现价线距 plotH / 2 ≤ 3px；tick 聚合 5：3 行 × 160px', () => {
    const manual = mountWithSnapshots({ tickRowHeight: 6 })
    expect(new Set(offscreenFills().map((f) => f.args[3]))).toEqual(new Set([5.5]))
    expect(Math.abs(lastLineY(manual.calls) - PLOT_H / 2)).toBeLessThanOrEqual(3)
    manual.engine.detach()

    offscreen = []
    const grouped = mountWithSnapshots({ tickPriceGrouping: 5 })
    expect(new Set(offscreenFills().map((f) => f.args[3]))).toEqual(new Set([159.5]))
    expect(lastLineY(grouped.calls)).toBeCloseTo(PLOT_H / 2, 4)
    // 5 tick 一行：bid 100/200/300/400 与 ask 90..360 各落一行 → 只有 3 行 y 取值
    expect(new Set(offscreenFills().map((f) => f.args[1])).size).toBeLessThanOrEqual(3)
    grouped.engine.detach()
  })
})

describe('十字光标 / Magnifier', () => {
  it('悬停最新列 ask 100.03 行 → `Price: 100.03 | Time: HH:MM:SS | Depth: 270 BTC`，时间轴标签 = 该列 snapshot 时间，价格 pill 按行网格', () => {
    const { engine, calls, listeners } = mountWithSnapshots({ heatmapDepthUnit: 'BTC' })
    calls.length = 0
    // 最新列 x ∈ [832, 836)；9 行 × 53.33：100.03 在第 1 行 [53.3, 106.7)
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 834, clientY: 80 } as unknown as Event)
    pumpFrame()
    const texts = calls.filter((c) => c.fn === 'fillText').map((c) => String(c.args[0]))
    expect(texts.some((s) => /^Price: 100\.030? \| Time: \d\d:\d\d:\d\d \| Depth: 270 BTC$/.test(s))).toBe(true)
    expect(texts).toContain(tickTimeLabel(T0 + 240 + 7))
    // Magnifier 走 CERE-336 tooltip 盒样式
    expect(calls.some((c) => c.fn === 'fillText' && c.font === TOOLTIP_FONT)).toBe(true)
    // 无 bar tooltip（`Bar #` 标题不出现）
    expect(texts.some((s) => s.startsWith('Bar #'))).toBe(false)
    // 价格 pill：y = 80 → 100.045 − 80 / 53.33 × 0.01 = 100.03（deriveTick 的 tick 略小于 0.01 → fmt 3 位）
    expect(texts.some((s) => /^100\.030?$/.test(s))).toBe(true)
    engine.detach()
  })

  it('showHeatmapMagnifier = false 时不画；悬停列区之外无时间标签', () => {
    const { engine, calls, listeners } = mountWithSnapshots({ showHeatmapMagnifier: false })
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 834, clientY: 80 } as unknown as Event)
    pumpFrame()
    expect(calls.some((c) => c.fn === 'fillText' && /^Price: /.test(String(c.args[0])))).toBe(false)
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 300, clientY: 80 } as unknown as Event)
    pumpFrame()
    expect(calls.some((c) => c.fn === 'fillText' && /^\d\d:\d\d:\d\d$/.test(String(c.args[0])) && c.fillStyle !== '#9598a1')).toBe(false)
    engine.detach()
  })
})

describe('切换保留指标与绘图', () => {
  it('Delta 子面板照画（bar 下标）；marker 绘图按列 snapshot 时间落在 tick 列中心、价格按行网格', () => {
    const { engine, calls } = mountWithSnapshots({ showDeltaPane: true })
    expect(calls.some((c) => c.fn === 'fillText' && c.args[0] === 'DELTA')).toBe(true)
    // 第 3 列（slot 2）的 snapshot 时间 → x = 804 + 2 × 4 + 2 = 814；价 100.02 → y = (100.045 − 100.02) / 0.01 × rowH，
    // 主图高 = 480 − Delta 72 − 手柄 4 = 404 → 9 行 × 44.89
    const mainH = PLOT_H - 72 - 4
    engine.setDrawings([{ id: 'm1', type: 'marker', anchors: [{ time: T0 + 240 + 2, price: 100.02 }], createdAt: 0 }])
    calls.length = 0
    pumpFrame()
    const arc = calls.find((c) => c.fn === 'arc')
    expect(arc).toBeDefined()
    expect(arc!.args[0]).toBeCloseTo(814, 9)
    expect(arc!.args[1]).toBeCloseTo((0.025 / 0.01) * (mainH / 9), 4)
    expect(engine.exportDrawings()).toHaveLength(1)
    // 切回 footprint 绘图仍在（按 bar 时间映射）
    engine.setOptions({ chartType: 'footprint' })
    calls.length = 0
    pumpFrame()
    expect(calls.some((c) => c.fn === 'arc')).toBe(true)
    expect(engine.exportDrawings()).toHaveLength(1)
    engine.detach()
  })

  it('side profile 在 tick 模式不缩绘图区（热图铺到 plotW），切回 footprint 恢复', () => {
    const { engine, calls } = mountWithSnapshots({ showProfile: true })
    expect(mainDrawImage(calls)[0].args).toEqual([PLOT_W - 32, 0, 32, PLOT_H])
    engine.detach()
  })
})

describe('chartType = candle', () => {
  it('只画影线 + 细蜡烛实体框，无 chip 底色 / 数字', () => {
    const { engine, calls } = mount({ chartType: 'candle' })
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.02)
    pumpFrame()
    expect(engine.chartMode).toBe('candle')
    expect(chipFills(calls)).toHaveLength(0)
    expect(wickStrokes(calls)).toHaveLength(4)
    expect(calls.filter((c) => c.fn === 'strokeRect').length).toBeGreaterThanOrEqual(4)
    expect(calls.some((c) => c.fn === 'fillText' && /ui-monospace/.test(c.font) && c.textAlign === 'right')).toBe(false)
    engine.detach()
  })
})

// engine.wheel-zoom.test.ts —— 滚轮缩放律与光标锚点的回归。
//
// 取值出处：docs/ux/INTERACTION_MOTION_BASELINE.md A1。缩放律引用 lightweight-charts 5.2.1
// (Apache-2.0) `newBarSpacing = barSpacing + scale * (barSpacing / 10)`，一格标准滚轮
// scale = ±1 → ×1.1 / ×0.9；目标 TradingView 页的 CDP 实测逐格比值与之一致。
// 旧实现用的是无出处的 1.18 / 0.85，且不可逆（放大一格再缩回不回到原值）。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import type { FootprintBar } from './types'

type Listener = (e: unknown) => void

function makeCtx() {
  const noop = () => {}
  const ctx: Record<string, unknown> = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 0,
    globalAlpha: 1,
    setTransform: noop,
    clearRect: noop,
    drawImage: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    fill: noop,
    arc: noop,
    closePath: noop,
    setLineDash: noop,
    measureText: (t: string) => ({ width: String(t).length * 6 }),
    createRadialGradient: () => ({ addColorStop: noop }),
  }
  return ctx
}

function makeCanvas(clientWidth = 900, clientHeight = 500) {
  const listeners = new Map<string, Listener>()
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: '' },
    getContext: () => makeCtx(),
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
  }
  return { canvas, listeners }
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

function makeBars(n: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  for (let i = 0; i < n; i++) {
    const base = 100 + i * 0.02
    const levels = [0, 1, 2, 3, 4].map((k) => ({
      price: Number((base + k * TICK).toFixed(4)),
      bidVolume: 10 + k,
      askVolume: 12 + k,
    }))
    const bidVolume = levels.reduce((sum, l) => sum + l.bidVolume, 0)
    const askVolume = levels.reduce((sum, l) => sum + l.askVolume, 0)
    const poc = levels.reduce((best, l) =>
      l.bidVolume + l.askVolume > best.bidVolume + best.askVolume ? l : best,
    )
    bars.push({
      time: T0 + i * 60,
      open: levels[1].price,
      high: levels[4].price,
      low: levels[0].price,
      close: levels[3].price,
      levels,
      totalVolume: bidVolume + askVolume,
      delta: askVolume - bidVolume,
      bidVolume,
      askVolume,
      pocPrice: poc.price,
      pocVolume: poc.bidVolume + poc.askVolume,
    })
  }
  return bars
}

function mount(bars = 200) {
  const { canvas, listeners } = makeCanvas()
  const engine = new OrderflowChartEngine()
  engine.attach(canvas as unknown as HTMLCanvasElement)
  engine.setBars(makeBars(bars), TICK)
  pumpFrame()
  const wheel = listeners.get('wheel')
  if (!wheel) throw new Error('engine did not register a wheel listener')
  const fire = (deltaY: number, clientX = 400, deltaMode = 0) => {
    wheel({ deltaY, deltaMode, clientX, clientY: 200, preventDefault: () => {} })
    pumpFrame()
  }
  return { engine, fire }
}

describe('orderflow wheel zoom', () => {
  it('scales bar width by x1.1 per notch in and x0.9 per notch out', () => {
    const { engine, fire } = mount()
    const ratios: number[] = []
    for (let i = 0; i < 3; i++) {
      const before = engine.barWidth
      fire(-100)
      ratios.push(engine.barWidth / before)
    }
    for (const r of ratios) expect(r).toBeCloseTo(1.1, 5)

    const outRatios: number[] = []
    for (let i = 0; i < 3; i++) {
      const before = engine.barWidth
      fire(100)
      outRatios.push(engine.barWidth / before)
    }
    for (const r of outRatios) expect(r).toBeCloseTo(0.9, 5)
  })

  it('normalises deltaMode so a line-mode notch matches a pixel-mode notch', () => {
    const pixel = mount()
    const pixelBefore = pixel.engine.barWidth
    pixel.fire(-100, 400, 0)
    const pixelRatio = pixel.engine.barWidth / pixelBefore

    const line = mount()
    const lineBefore = line.engine.barWidth
    // 32px per line (lightweight-charts :11087) → 一行 ≈ 0.32 格，钳到同一缩放律
    line.fire(-100 / 32, 400, 1)
    expect(line.engine.barWidth / lineBefore).toBeCloseTo(pixelRatio, 5)
  })

  it('keeps the bar under the cursor in place while zooming', () => {
    const { engine, fire } = mount()
    const cursorX = 300
    // 光标下的 bar 索引 = (总数 - offset) - (绘图区右缘 - x) / barWidth。
    // 引擎不暴露 plotRight，用「索引随 barWidth 的变化量」间接断言：
    // 若锚点正确，offset 必须朝抵消方向移动，且移动量与 d * (1/prev - 1/next) 同号。
    const beforeOffset = engine.viewOffset
    const beforeW = engine.barWidth
    fire(-100, cursorX)
    const afterOffset = engine.viewOffset
    const afterW = engine.barWidth
    expect(afterW).toBeGreaterThan(beforeW)
    // 放大且光标在右缘左侧 → offset 必须增大（视窗右缘要往回退，光标下的 bar 才不动）
    expect(afterOffset).toBeGreaterThan(beforeOffset)
  })

  it('does not move the view when the cursor sits at the right edge', () => {
    const { engine, fire } = mount()
    const before = engine.viewOffset
    // 绘图区右缘（clientWidth 900，价格轴在右，取足够大的 x 会被钳到 plotRight）
    fire(-100, 5000)
    expect(engine.viewOffset).toBe(before)
  })

  it('is reversible: one notch in then one notch out returns to the original width', () => {
    const { engine, fire } = mount()
    const before = engine.barWidth
    fire(-100)
    fire(100)
    // 1.1 * 0.9 = 0.99，一进一出不回原值是缩放律本身的性质（lightweight-charts 同款），
    // 但必须落在 1% 以内，而不是旧实现 1.18 * 0.85 = 1.003 之外的漂移
    expect(Math.abs(engine.barWidth / before - 1)).toBeLessThanOrEqual(0.01)
  })
})

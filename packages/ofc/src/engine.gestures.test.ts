// engine.gestures.test.ts —— 订单流画布手势的无头行为回归。
//
// 复用 engine.wheel-zoom.test.ts 的假 canvas + listener 捕获 + 手动 rAF：
// 直接回读引擎状态，避免从 DOM 事件阶段推断手势是否生效。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from './engine'
import type { FootprintBar } from './types'

type Listener = (event: unknown) => void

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
    measureText: (text: string) => ({ width: String(text).length * 6 }),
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
    style: { touchAction: '', cursor: '' },
    getContext: () => makeCtx(),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
  }
  return { canvas, listeners }
}

let pending: FrameRequestCallback | null = null
let mounted: OrderflowChartEngine[] = []

function pumpFrame() {
  const callback = pending
  pending = null
  if (callback) callback(0)
}

beforeEach(() => {
  pending = null
  mounted = []
  const globals = globalThis as Record<string, unknown>
  globals.requestAnimationFrame = (callback: FrameRequestCallback) => {
    pending = callback
    return 1
  }
  globals.cancelAnimationFrame = () => {
    pending = null
  }
  globals.window = {
    devicePixelRatio: 1,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
})

afterEach(() => {
  for (const engine of mounted) engine.detach()
  vi.useRealTimers()
  const globals = globalThis as Record<string, unknown>
  delete globals.requestAnimationFrame
  delete globals.cancelAnimationFrame
  delete globals.window
})

const CANVAS_HEIGHT = 500
const AXIS_HEIGHT = 20
const TICK = 0.01
const T0 = 1_700_000_000

function makeBars(count: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  for (let i = 0; i < count; i++) {
    const base = 100 + i * 0.02
    const levels = [0, 1, 2, 3, 4].map((step) => ({
      price: Number((base + step * TICK).toFixed(4)),
      bidVolume: 10 + step,
      askVolume: 12 + step,
    }))
    const bidVolume = levels.reduce((sum, level) => sum + level.bidVolume, 0)
    const askVolume = levels.reduce((sum, level) => sum + level.askVolume, 0)
    const poc = levels.reduce((best, level) =>
      level.bidVolume + level.askVolume > best.bidVolume + best.askVolume ? level : best,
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

function mount(
  options: ConstructorParameters<typeof OrderflowChartEngine>[0] = {},
  barCount = 200,
) {
  const { canvas, listeners } = makeCanvas()
  const engine = new OrderflowChartEngine(options)
  mounted.push(engine)
  engine.attach(canvas as unknown as HTMLCanvasElement)
  engine.setBars(makeBars(barCount), TICK)
  pumpFrame()
  return { engine, listeners }
}

function pointer(
  listeners: Map<string, Listener>,
  type: string,
  clientX: number,
  clientY: number,
  pointerId = 1,
  pointerType = 'mouse',
) {
  const listener = listeners.get(type)
  if (!listener) throw new Error(`engine did not register a ${type} listener`)
  listener({ pointerId, pointerType, clientX, clientY, preventDefault: () => {} })
}

function wheel(listeners: Map<string, Listener>, deltaY: number, clientX = 400) {
  const listener = listeners.get('wheel')
  if (!listener) throw new Error('engine did not register a wheel listener')
  listener({ deltaY, deltaMode: 0, clientX, clientY: 200, preventDefault: () => {} })
}

describe('orderflow pointer gestures', () => {
  it('mouse drag pans by rounded bar delta', () => {
    const { engine, listeners } = mount()
    const startX = 200
    const deltaX = engine.barWidth * 2.4

    pointer(listeners, 'pointerdown', startX, 100)
    pointer(listeners, 'pointermove', startX + deltaX / 2, 100)
    pointer(listeners, 'pointermove', startX + deltaX, 100)
    pointer(listeners, 'pointerup', startX + deltaX, 100)

    expect(engine.viewOffset).toBe(Math.round(deltaX / engine.barWidth))
  })

  it('pointerup stops panning without inertia', () => {
    const { engine, listeners } = mount()
    pointer(listeners, 'pointerdown', 200, 100)
    pointer(listeners, 'pointermove', 300, 100)
    pointer(listeners, 'pointerup', 300, 100)
    const stoppedOffset = engine.viewOffset
    const stoppedWidth = engine.barWidth

    vi.useFakeTimers()
    vi.advanceTimersByTime(2_000)
    pumpFrame()
    pumpFrame()
    pumpFrame()

    expect(engine.viewOffset).toBe(stoppedOffset)
    expect(engine.barWidth).toBe(stoppedWidth)
  })

  it('pan clamps at both history bounds', () => {
    const barCount = 200
    const { engine, listeners } = mount({}, barCount)

    pointer(listeners, 'pointerdown', 200, 100)
    pointer(listeners, 'pointermove', 20_000, 100)
    pointer(listeners, 'pointerup', 20_000, 100)
    expect(engine.viewOffset).toBe(barCount - 4)

    pointer(listeners, 'pointerdown', 20_000, 100)
    pointer(listeners, 'pointermove', -20_000, 100)
    pointer(listeners, 'pointerup', -20_000, 100)
    expect(engine.viewOffset).toBe(0)
  })

  it('touch pinch scales within bounds and pans by midpoint', () => {
    const { engine, listeners } = mount({
      barWidthDefault: 20,
      barWidthMin: 10,
      barWidthMax: 30,
    })

    pointer(listeners, 'pointerdown', 100, 200, 1, 'touch')
    pointer(listeners, 'pointerdown', 200, 200, 2, 'touch')
    pointer(listeners, 'pointermove', 101, 200, 2, 'touch')
    expect(engine.barWidth).toBe(10)
    expect(engine.viewOffset).toBe(0)

    pointer(listeners, 'pointermove', 400, 200, 2, 'touch')
    expect(engine.barWidth).toBe(30)
    expect(engine.viewOffset).toBe(3)
  })

  it('draw mode suppresses wheel zoom and drag pan', () => {
    const { engine, listeners } = mount()
    const beforeWidth = engine.barWidth
    const beforeOffset = engine.viewOffset
    engine.startDrawing('marker')

    wheel(listeners, -100)
    pointer(listeners, 'pointerdown', 200, 100)
    pointer(listeners, 'pointermove', 500, 150)
    pointer(listeners, 'pointerup', 500, 150)

    expect(engine.barWidth).toBe(beforeWidth)
    expect(engine.viewOffset).toBe(beforeOffset)
  })

  it('divider drag resizes pane without panning', () => {
    const { engine, listeners } = mount({ showDeltaPane: true, axisHeight: AXIS_HEIGHT })
    const beforeLayout = engine.paneLayout
    const dividerY = CANVAS_HEIGHT - AXIS_HEIGHT - beforeLayout.delta - 2

    pointer(listeners, 'pointerdown', 300, dividerY)
    pointer(listeners, 'pointermove', 300, dividerY - 30)
    pointer(listeners, 'pointerup', 300, dividerY - 30)

    expect(engine.paneLayout.delta).toBe(beforeLayout.delta + 30)
    expect(engine.viewOffset).toBe(0)
  })

  it('stats title click toggles collapse without panning', () => {
    const { engine, listeners } = mount({ showStatsPane: true, axisHeight: AXIS_HEIGHT })
    const titleY = CANVAS_HEIGHT - AXIS_HEIGHT - engine.paneLayout.stats + 10
    const before = engine.statsPaneCollapsed

    pointer(listeners, 'pointerdown', 100, titleY)
    pointer(listeners, 'pointerup', 100, titleY)

    expect(engine.statsPaneCollapsed).toBe(!before)
    expect(engine.viewOffset).toBe(0)
  })

  it('mouse hover follows pointer and clears on leave', () => {
    const { engine, listeners } = mount()

    pointer(listeners, 'pointermove', 123, 234)
    expect(engine.hoverPoint).toEqual({ x: 123, y: 234 })

    pointer(listeners, 'pointerleave', 123, 234)
    expect(engine.hoverPoint).toBeNull()
  })
})

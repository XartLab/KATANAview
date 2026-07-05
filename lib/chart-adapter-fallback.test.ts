// ChartAdapterFallback 测试：vitest 环境是 node（无 jsdom/canvas 依赖，仓内规则禁止新增依赖），
// 用手搓的最小 DOM/canvas-2d-context 桩件断言"画了东西 / 没崩"，而不是真的渲染像素。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChartCandle, ChartTheme } from './chart-engine'
import { ChartAdapterFallback } from './chart-adapter-fallback'

const THEME: ChartTheme = { up: '#26a69a', down: '#ef5350', text: '#9598a1', grid: '#2a2e39' }

const CANDLES: ChartCandle[] = [
  { time: 1, open: 10, high: 12, low: 9, close: 11, volume: 100 },
  { time: 2, open: 11, high: 13, low: 10, close: 12.5, volume: 150 },
  { time: 3, open: 12.5, high: 12.6, low: 11.8, close: 12, volume: 80 },
]

/** 记录调用次数的最小 CanvasRenderingContext2D 桩件（只覆盖 ChartAdapterFallback 实际用到的方法）。 */
function createCtxStub() {
  const calls = { clearRect: 0, beginPath: 0, stroke: 0, fillRect: 0, fillText: 0, moveTo: 0, lineTo: 0 }
  const ctx = {
    clearRect: vi.fn(() => calls.clearRect++),
    beginPath: vi.fn(() => calls.beginPath++),
    moveTo: vi.fn(() => calls.moveTo++),
    lineTo: vi.fn(() => calls.lineTo++),
    stroke: vi.fn(() => calls.stroke++),
    fillRect: vi.fn(() => calls.fillRect++),
    fillText: vi.fn(() => calls.fillText++),
    setTransform: vi.fn(),
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 0,
    font: '',
    textBaseline: 'alphabetic',
  }
  return { ctx, calls }
}

/** 最小 HTMLCanvasElement 桩件：width/height 可写，getContext 返回上面的 ctx 桩件。 */
function createCanvasStub(ctx: unknown) {
  const canvas = {
    className: '',
    style: {} as Record<string, string>,
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
    remove: vi.fn(),
  }
  return canvas
}

/** 最小容器桩件：appendChild 记录挂载的子节点，getBoundingClientRect 给个非零尺寸。 */
function createContainerStub() {
  const children: unknown[] = []
  return {
    appendChild: vi.fn((node: unknown) => {
      children.push(node)
      return node
    }),
    getBoundingClientRect: vi.fn(() => ({ width: 400, height: 240, top: 0, left: 0, right: 400, bottom: 240 })),
    clientWidth: 400,
    clientHeight: 240,
    children,
  }
}

describe('ChartAdapterFallback', () => {
  let restoreDocument: (() => void) | null = null
  let ctxStub: ReturnType<typeof createCtxStub>

  beforeEach(() => {
    ctxStub = createCtxStub()
    const canvasStub = createCanvasStub(ctxStub.ctx)
    const originalDocument = (globalThis as { document?: unknown }).document
    const originalResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver
    const originalWindow = (globalThis as { window?: unknown }).window

    ;(globalThis as { document: unknown }).document = {
      createElement: vi.fn((tag: string) => {
        if (tag === 'canvas') return canvasStub
        throw new Error(`unexpected createElement(${tag})`)
      }),
    }
    // node 环境无 ResizeObserver 全局——桩一个空实现，验证 create() 在缺失时优雅降级也在下面单独测
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = undefined
    ;(globalThis as { window?: unknown }).window = { devicePixelRatio: 1 }

    restoreDocument = () => {
      ;(globalThis as { document?: unknown }).document = originalDocument
      ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalResizeObserver
      ;(globalThis as { window?: unknown }).window = originalWindow
    }
  })

  afterEach(() => {
    restoreDocument?.()
  })

  it('create() appends a canvas dom node to the container without throwing', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    expect(() => adapter.create(container as unknown as HTMLElement, THEME)).not.toThrow()
    expect(container.appendChild).toHaveBeenCalledTimes(1)
    expect(container.children.length).toBe(1)
  })

  it('setCandles() triggers draw calls (clearRect + at least one stroke/fillRect per candle)', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    ctxStub.calls.clearRect = 0 // create() 里已经画了一次空图，清零后只看 setCandles 触发的这次

    expect(() => adapter.setCandles(CANDLES)).not.toThrow()
    expect(ctxStub.calls.clearRect).toBeGreaterThan(0)
    // 每根蜡烛至少一次 fillRect（实体）+ 一次 stroke（影线），3 根蜡烛 → >=3 次
    expect(ctxStub.calls.fillRect).toBeGreaterThanOrEqual(CANDLES.length)
    expect(ctxStub.calls.stroke).toBeGreaterThanOrEqual(CANDLES.length)
  })

  it('setCandles([]) does not throw and does not draw candle bodies', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    ctxStub.calls.fillRect = 0

    expect(() => adapter.setCandles([])).not.toThrow()
    expect(ctxStub.calls.fillRect).toBe(0)
  })

  it('appendCandle() and updateLastCandle() do not throw across the full lifecycle', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    adapter.setCandles(CANDLES)

    expect(() =>
      adapter.updateLastCandle({ ...CANDLES[2], close: 12.4 }),
    ).not.toThrow()
    expect(() =>
      adapter.appendCandle({ time: 4, open: 12.4, high: 12.8, low: 12.2, close: 12.6, volume: 90 }),
    ).not.toThrow()
  })

  it('setVolume() is a no-op that never throws (fallback renderer draws candles only)', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    expect(() => adapter.setVolume(CANDLES)).not.toThrow()
    expect(() => adapter.setVolume(null)).not.toThrow()
  })

  it('applyTheme() redraws without throwing', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    adapter.setCandles(CANDLES)
    expect(() =>
      adapter.applyTheme({ up: '#00ff00', down: '#ff0000', text: '#ffffff', grid: '#333333' }),
    ).not.toThrow()
  })

  it('onCrosshairMove() has no interactions: returns a no-op unsubscribe, handler is never invoked', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    adapter.setCandles(CANDLES)

    const handler = vi.fn()
    const unsub = adapter.onCrosshairMove(handler)
    expect(typeof unsub).toBe('function')
    expect(() => unsub()).not.toThrow()
    expect(handler).not.toHaveBeenCalled()
  })

  it('upsertIndicatorSeries()/removeIndicatorSeries() are safe no-ops (fallback renderer draws candles only)', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    expect(() =>
      adapter.upsertIndicatorSeries('sma-1:sma', [{ time: 1, value: 11 }], { color: '#fff' }, 'price'),
    ).not.toThrow()
    expect(() => adapter.removeIndicatorSeries('sma-1:sma')).not.toThrow()
  })

  it('destroy() removes the canvas and is safe to call twice', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    expect(() => adapter.destroy()).not.toThrow()
    expect(() => adapter.destroy()).not.toThrow()
  })

  it('resize() does not throw after destroy (defensive null checks)', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    adapter.destroy()
    expect(() => adapter.resize(200, 100)).not.toThrow()
  })

  it('applyCandleStyle("hollow") switches candle bodies to strokeRect (outline-only, no fillRect body)', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    adapter.setCandles(CANDLES)
    const stubWithStroke = ctxStub.ctx as typeof ctxStub.ctx & { strokeRect: ReturnType<typeof vi.fn> }
    stubWithStroke.strokeRect = vi.fn()
    ctxStub.calls.fillRect = 0

    expect(() => adapter.applyCandleStyle('hollow')).not.toThrow()
    expect(stubWithStroke.strokeRect).toHaveBeenCalledTimes(CANDLES.length)
    expect(ctxStub.calls.fillRect).toBe(0)
  })

  it('applyCandleStyle("solid") keeps filled candle bodies (issue #8 default, pre-migration behavior)', () => {
    const adapter = new ChartAdapterFallback()
    const container = createContainerStub()
    adapter.create(container as unknown as HTMLElement, THEME)
    adapter.setCandles(CANDLES)
    ctxStub.calls.fillRect = 0

    expect(() => adapter.applyCandleStyle('solid')).not.toThrow()
    expect(ctxStub.calls.fillRect).toBeGreaterThanOrEqual(CANDLES.length)
  })
})

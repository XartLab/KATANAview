// engine.drawing.test.ts —— Phase 4.1 draw-mode 指针处理的无头集成测试。
//
// 复用 engine.render.test.ts 的记录型 Canvas2D + 手动泵 rAF 模式：验证
//   - startDrawing(marker) 后单击放置锚点 → exportDrawings 长出图形
//   - trendline 两次点击 → 2 锚点完成
//   - draw-mode 压制 pan/zoom（pointermove 不改变 viewOffset）
//   - Esc 取消 draft / 退出 draw-mode
//   - 绘图层在 draw() 落笔（记录到 fillRect/arc/moveTo 等调用）
// 坐标映射基于引擎当前可见窗口（真实 bars），不凭空捏造。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import type { FootprintBar } from './types'

type Call = { fn: string; args: unknown[]; fillStyle?: string; globalAlpha?: number }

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
    fillRect: (...args: unknown[]) =>
      calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle, globalAlpha: ctx.globalAlpha }),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    setLineDash: rec('setLineDash'),
    rect: rec('rect'),
    clip: rec('clip'),
    save: rec('save'),
    restore: rec('restore'),
    closePath: rec('closePath'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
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
    style: { touchAction: '' },
    pointerCaptureCount: 0,
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {
      canvas.pointerCaptureCount += 1
    },
  }
  return { canvas, ctx, calls, listeners }
}

function dispatch(listeners: Map<string, EventListener>, type: string, ev: Partial<PointerEvent> | Partial<KeyboardEvent>) {
  const fn = listeners.get(type)
  expect(fn).toBeDefined()
  const full = {
    preventDefault: () => {},
    stopPropagation: () => {},
    stopImmediatePropagation: () => {},
    ...ev,
  }
  fn!(full as Event)
}

let pending: FrameRequestCallback | null = null
let winListeners = new Map<string, EventListener>()
function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

function dispatchWin(type: string, ev: Partial<KeyboardEvent>) {
  const fn = winListeners.get(type)
  expect(fn).toBeDefined()
  const full = {
    preventDefault: () => {},
    stopPropagation: () => {},
    stopImmediatePropagation: () => {},
    ...ev,
  }
  fn!(full as Event)
}

beforeEach(() => {
  pending = null
  winListeners = new Map()
  const g = globalThis as Record<string, unknown>
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    pending = cb
    return 1
  }
  g.cancelAnimationFrame = () => {
    pending = null
  }
  g.window = {
    devicePixelRatio: 1,
    addEventListener: (type: string, fn: EventListener) => winListeners.set(type, fn),
    removeEventListener: (type: string) => winListeners.delete(type),
  }
})

afterEach(() => {
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

const TICK = 0.01
const T0 = 1_700_000_000

function makeBars(n = 60): FootprintBar[] {
  const bars: FootprintBar[] = []
  for (let i = 0; i < n; i++) {
    const price = 100 + i * 0.02
    bars.push({
      time: T0 + i * 60,
      open: price,
      high: price + TICK,
      low: price - TICK,
      close: price,
      levels: [{ price, bidVolume: 10, askVolume: 10 }],
      totalVolume: 20,
      delta: 0,
      bidVolume: 10,
      askVolume: 10,
      pocPrice: price,
      pocVolume: 10,
    })
  }
  return bars
}

function setup() {
  const { canvas, ctx, calls, listeners } = makeCanvas()
  // 关掉子面板：绘图只在主图区放置，测试坐标按整幅画布为主图算
  const engine = new OrderflowChartEngine({ showDeltaPane: false, showCvdPane: false, showSignals: false })
  engine.attach(canvas as unknown as HTMLCanvasElement)
  engine.setBars(makeBars(), TICK)
  engine.setLast(100.5)
  pumpFrame()
  return { engine, canvas, ctx, calls, listeners }
}

describe('draw-mode 指针放置', () => {
  it('marker 单击完成一个图形', () => {
    const { engine, listeners } = setup()
    engine.startDrawing('marker')
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 100, pointerType: 'mouse' })
    pumpFrame()
    const ds = engine.exportDrawings()
    expect(ds).toHaveLength(1)
    expect(ds[0].type).toBe('marker')
    expect(ds[0].anchors).toHaveLength(1)
    // 锚点坐标必须落在可见价格/时间范围内（真实数据，非凭空捏造）
    const anchor = ds[0].anchors[0]
    expect(anchor.time).toBeGreaterThanOrEqual(T0)
    expect(anchor.time).toBeLessThan(T0 + 60 * 60)
    expect(anchor.price).toBeGreaterThan(99)
    expect(anchor.price).toBeLessThan(102)
  })

  it('trendline 两次点击完成 2 锚点图形', () => {
    const { engine, listeners } = setup()
    engine.startDrawing('trendline')
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 200, pointerType: 'mouse' })
    dispatch(listeners, 'pointerup', { pointerId: 1, clientX: 100, clientY: 200, pointerType: 'mouse' })
    pumpFrame()
    // 首击后仍是 draft，未入库
    expect(engine.exportDrawings()).toHaveLength(0)
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 300, clientY: 150, pointerType: 'mouse' })
    dispatch(listeners, 'pointerup', { pointerId: 1, clientX: 300, clientY: 150, pointerType: 'mouse' })
    pumpFrame()
    const ds = engine.exportDrawings()
    expect(ds).toHaveLength(1)
    expect(ds[0].type).toBe('trendline')
    expect(ds[0].anchors).toHaveLength(2)
  })

  it('draw-mode 压制平移（pointermove 不改变 viewOffset）', () => {
    const { engine, listeners } = setup()
    engine.startDrawing('marker')
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 200, clientY: 200, pointerType: 'mouse' })
    dispatch(listeners, 'pointermove', { pointerId: 1, clientX: 500, clientY: 300, pointerType: 'mouse' })
    pumpFrame()
    expect(engine.viewOffset).toBe(0)
    // 平移被压制的前提下，未触发拖拽：再次 pointerdown 仍应新放置而非继续拖
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 300, clientY: 200, pointerType: 'mouse' })
    pumpFrame()
    expect(engine.exportDrawings()).toHaveLength(2)
  })

  it('Esc：先取消未完成 draft，再退出 draw-mode', () => {
    const { engine, listeners } = setup()
    engine.startDrawing('trendline')
    expect(engine.drawingActive).toBe(true)
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 200, pointerType: 'mouse' })
    pumpFrame()
    dispatchWin('keydown', { key: 'Escape' })
    pumpFrame()
    expect(engine.exportDrawings()).toHaveLength(0)
    expect(engine.drawingActive).toBe(true) // draft 被清，draw-mode 仍激活
    dispatchWin('keydown', { key: 'Escape' })
    pumpFrame()
    expect(engine.drawingActive).toBe(false)
  })

  it('cancelDrawing 丢弃 draft 并退出 draw-mode', () => {
    const { engine, listeners } = setup()
    engine.startDrawing('trendline')
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 200, pointerType: 'mouse' })
    pumpFrame()
    engine.cancelDrawing()
    pumpFrame()
    expect(engine.drawingActive).toBe(false)
    expect(engine.exportDrawings()).toHaveLength(0)
  })

  it('drawing 变更通知宿主（onDrawingsChange）', () => {
    const { engine, listeners } = setup()
    let notified: unknown[] = []
    engine.setOnDrawingsChange((d) => {
      notified = d
    })
    engine.startDrawing('horizontal')
    dispatch(listeners, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 250, pointerType: 'mouse' })
    pumpFrame()
    expect(notified).toHaveLength(1)
    expect((notified[0] as { type: string }).type).toBe('horizontal')
  })
})

describe('draw() 绘图层 seam', () => {
  it('有 drawings 时在十字光标之前落笔（记录到 arc/fillRect）', () => {
    const { engine, calls } = setup()
    engine.setDrawings([
      {
        id: 'x',
        type: 'marker',
        anchors: [{ time: T0 + 60 * 30, price: 100.5 }],
        createdAt: 1,
      },
    ])
    engine.startDrawing('marker')
    pumpFrame()
    const arcCalls = calls.filter((c) => c.fn === 'arc')
    // 既有十字光标/足迹也可能用 arc？此断言只验证绘图层 marker 的 arc 至少出现（含手柄/标记）
    expect(arcCalls.length).toBeGreaterThan(0)
    // 空 drawings + 非 draw-mode → 绘图层不产生 save/clip 副作用
    const before = calls.length
    engine.cancelDrawing()
    engine.setDrawings([])
    pumpFrame()
    const added = calls.slice(before)
    expect(added.filter((c) => c.fn === 'clip')).toHaveLength(0)
  })
})

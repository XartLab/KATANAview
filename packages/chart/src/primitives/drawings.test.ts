// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Drawing } from '../drawings/types'
import { DEFAULT_OPTIONS, type Bar } from '../model/types'
import { drawingLayer } from './drawings'
import type { PrimitiveScope } from './primitive'

// 绘图层的手势：两次单击落一条趋势线、预览、选中、拖锚点、Esc 的次序、删除、隐藏与锁定。
// 坐标：第 i 根在 x = i * 10，价格 p 在 y = 500 - p（窗格 800 × 400）。

type Call = { op: string; args: unknown[] }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

// Node 里没有 Path2D：画法只把路径交给 ctx.stroke / fill，这里给个什么都收的替身。
class FakePath2D {
  constructor() {
    return new Proxy(this, { get: (target, key) => (key in target ? Reflect.get(target, key) : () => {}) })
  }
}
globalThis.Path2D ??= FakePath2D as unknown as typeof Path2D

const bars: Bar[] = Array.from({ length: 60 }, (_, i) => ({
  time: Date.UTC(2026, 9, 22, 9, i),
  open: 100,
  high: 110,
  low: 90,
  close: 105,
  volume: 1,
}))

function scope(ctx: CanvasRenderingContext2D): PrimitiveScope {
  return {
    ctx,
    dpr: 1,
    width: 800,
    height: 400,
    bars,
    visible: { from: 0, to: 59 },
    barSpacing: 10,
    options: DEFAULT_OPTIONS,
    precision: 2,
    now: 0,
    x: (logical) => logical * 10,
    y: (price) => 500 - price,
    logicalAt: (x) => x / 10,
    priceAt: (y) => 500 - y,
    column: (index) => index * 10,
    format: (value) => value.toFixed(2),
    legend: null,
  }
}

function setup() {
  const changes: (readonly Drawing[])[] = []
  let done = 0
  const layer = drawingLayer({
    onChange: (drawings) => changes.push(drawings),
    onToolDone: () => done++,
    timeZone: () => 'UTC',
  })
  const { ctx, calls } = recorder()
  const paint = () => {
    calls.length = 0
    layer.draw!(scope(ctx))
    return calls
  }
  paint()
  return { layer, changes, paint, done: () => done }
}

describe('绘图层', () => {
  it('趋势线：两次单击落在整根 K 线上，画完工具放下、新线选中', () => {
    const { layer, changes, paint, done } = setup()
    layer.setTool('trend-line')
    expect(layer.hitTest!(100, 100)?.cursor).toBe('crosshair')
    layer.click({ x: 101, y: 380 })
    expect(changes).toHaveLength(0)
    // 第一个点落下后，预览跟着指针（命中测试记下的位置）画出整条线。
    layer.hitTest!(300, 300)
    expect(paint().some((call) => call.op === 'stroke')).toBe(true)
    layer.click({ x: 302, y: 300 })
    expect(done()).toBe(1)
    expect(changes).toHaveLength(1)
    const [line] = layer.drawings()
    expect(line.kind).toBe('trend-line')
    expect(line.points.map((p) => p.time)).toEqual([bars[10].time / 1000, bars[30].time / 1000])
    expect(line.points.map((p) => p.price)).toEqual([120, 200])
    // 趋势线默认不在价格轴上标价；水平线默认标（照 TradingView 的出厂样式）。
    expect(layer.axisLabels!(scope(recorder().ctx))).toEqual([])
    layer.setTool('horizontal-line')
    layer.click({ x: 100, y: 250 })
    expect(layer.axisLabels!(scope(recorder().ctx)).map((label) => label.text)).toEqual(['250.00'])
  })

  it('没拿工具时什么也不画、单击不落点', () => {
    const { layer, changes, paint } = setup()
    expect(paint()).toEqual([
      { op: 'save', args: [] },
      { op: 'scale', args: [1, 1] },
      { op: 'restore', args: [] },
    ])
    layer.click({ x: 100, y: 100 })
    expect(changes).toHaveLength(0)
    expect(layer.hitTest!(100, 100)).toBeNull()
  })

  it('拖锚点改一端；拖到一半取消回到原样', () => {
    const { layer, changes, paint } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 380 })
    layer.click({ x: 300, y: 300 })
    paint()
    const hit = layer.hitTest!(300, 300)
    expect(hit?.id.startsWith('drawing:')).toBe(true)
    hit!.drag!.move(400, 250)
    hit!.drag!.end()
    expect(layer.drawings()[0].points[1]).toEqual({ time: bars[40].time / 1000, price: 250 })
    expect(changes).toHaveLength(2)

    paint()
    const again = layer.hitTest!(400, 250)
    again!.drag!.move(500, 200)
    again!.drag!.cancel()
    expect(layer.drawings()[0].points[1]).toEqual({ time: bars[40].time / 1000, price: 250 })
  })

  it('没选中的线点中线身不能拖（按住拖是平移图表），选中后才能整体拖', () => {
    const { layer, paint } = setup()
    layer.setTool('horizontal-line')
    layer.click({ x: 100, y: 300 })
    expect(layer.cancel()).toBe(true) // 新线是选中的：Esc 取消选中
    paint()
    const before = layer.hitTest!(200, 300)
    expect(before?.cursor).toBe('pointer')
    expect(before?.drag).toBeUndefined()
    layer.click({ x: 200, y: 300 })
    paint()
    expect(layer.hitTest!(200, 300)?.drag).toBeDefined()
  })

  it('Esc 的次序：落了一半的点 → 工具 → 选中；Delete 删选中的', () => {
    const { layer, changes, done } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 380 })
    expect(layer.cancel()).toBe(true)
    expect(done()).toBe(0)
    expect(layer.cancel()).toBe(true)
    expect(done()).toBe(1)
    expect(layer.cancel()).toBe(false)

    layer.setTool('horizontal-line')
    layer.click({ x: 100, y: 300 })
    expect(layer.removeSelected()).toBe(true)
    expect(layer.drawings()).toHaveLength(0)
    expect(changes.at(-1)).toEqual([])
  })

  it('保持绘图模式：画完一个工具还拿着，新的不选中', () => {
    const { layer, done } = setup()
    layer.setTool('horizontal-line', true)
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 100, y: 200 })
    expect(layer.drawings()).toHaveLength(2)
    expect(done()).toBe(0)
    expect(layer.removeSelected()).toBe(false)
  })

  it('按 id 选中：选中的能删；隐藏的、不存在的选不中', () => {
    const { layer } = setup()
    layer.setTool('horizontal-line', true)
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 100, y: 200 })
    const [first, second] = layer.drawings()
    expect(layer.select(first.id)).toBe(true)
    expect(layer.removeSelected()).toBe(true)
    expect(layer.drawings().map((d) => d.id)).toEqual([second.id])
    expect(layer.select('missing')).toBe(false)
    layer.setDrawings([{ ...second, hidden: true }])
    expect(layer.select(second.id)).toBe(false)
    expect(layer.removeSelected()).toBe(false)
  })

  it('隐藏全部：不画、点不中；锁定全部：能选中，不能拖、不能删', () => {
    const { layer, paint } = setup()
    layer.setTool('horizontal-line')
    layer.click({ x: 100, y: 300 })
    layer.setLocked(true)
    paint()
    expect(layer.hitTest!(200, 300)?.drag).toBeUndefined()
    expect(layer.removeSelected()).toBe(false)
    layer.setLocked(false)
    layer.setHidden(true)
    expect(paint()).toHaveLength(3)
    expect(layer.hitTest!(200, 300)).toBeNull()
  })
})

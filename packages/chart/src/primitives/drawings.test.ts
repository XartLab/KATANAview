// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_VISIBILITY } from '../drawings/types'
import { cacheImage, setImageReader } from '../drawings/kinds/images'
import { tableCells } from '../drawings/kinds/table'
import type { Drawing } from '../drawings/types'
import { DEFAULT_OPTIONS, type Bar } from '../model/types'
import { defaultStyleFor } from '../drawings/specs'
import { DRAWING_HIT, drawingLayer } from './drawings'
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

// 主图上叠加的一条「均线」：每一根都是 200（K 线的开高低收在 90–110 之间，价格 200 的位置是 y=300）。
let overlay: number[] = []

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
    overlayValues: () => overlay,
    legend: null,
    studyShapes: () => [],
  }
}

function setup() {
  const changes: (readonly Drawing[])[] = []
  const texts: { drawing: Drawing; at: { x: number; y: number }; created: boolean }[] = []
  const tables: { cell: [number, number]; box: { left: number; top: number; width: number; height: number } }[] = []
  const selections: (readonly string[])[] = []
  let done = 0
  const layer = drawingLayer({
    onChange: (drawings) => changes.push(drawings),
    onToolDone: () => done++,
    timeZone: () => 'UTC',
    onSelect: (ids) => selections.push(ids),
    onTextEdit: (drawing, at, created) => texts.push({ drawing, at, created }),
    onTableEdit: (_drawing, cell, box) => tables.push({ cell, box }),
  })
  const { ctx, calls } = recorder()
  const paint = () => {
    calls.length = 0
    layer.draw!(scope(ctx))
    return calls
  }
  paint()
  return { layer, changes, paint, done: () => done, texts, tables, selections }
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

// 以下是补齐上游 manager 的部分（#1036）。每条都对应上游的一项手势，关掉对应功能就会失败。
const timeOf = (index: number) => bars[index].time / 1000
const screenOf = (point: { time: number; price: number }) => ({
  x: bars.findIndex((bar) => bar.time / 1000 === point.time) * 10,
  y: 500 - point.price,
})

describe('双击与再点结束变长工具', () => {
  it('折线：双击结束，落下三个顶点的折线', () => {
    const { layer, done } = setup()
    layer.setTool('polyline')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 200, y: 200 })
    layer.click({ x: 300, y: 300 })
    expect(layer.drawings()).toHaveLength(0)
    expect(layer.doubleClick({ x: 300, y: 300 })).toBe(true)
    const [line] = layer.drawings()
    expect(line.kind).toBe('polyline')
    expect(line.points).toHaveLength(3)
    expect(done()).toBe(1)
  })

  it('路径：再点最后一个顶点结束；只有一个点时点自己不结束也不重复落点', () => {
    const { layer } = setup()
    layer.setTool('path')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 101, y: 300 })
    expect(layer.drawings()).toHaveLength(0)
    layer.click({ x: 200, y: 200 })
    layer.click({ x: 201, y: 201 })
    const [path] = layer.drawings()
    expect(path.kind).toBe('path')
    expect(path.points).toHaveLength(2)
  })

  it('折线：点回第一个顶点封闭', () => {
    const { layer } = setup()
    layer.setTool('polyline')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 200, y: 200 })
    layer.click({ x: 300, y: 300 })
    layer.click({ x: 101, y: 300 })
    const [line] = layer.drawings()
    expect(line.points).toHaveLength(3)
    expect(line.closed).toBe(true)
  })

  it('不是变长工具时双击不结束任何东西', () => {
    const { layer } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    expect(layer.doubleClick({ x: 100, y: 300 })).toBe(false)
    expect(layer.drawings()).toHaveLength(0)
  })
})

describe('按住画', () => {
  it('画笔：按下挪动采样，松手才落下；落下后工具放下、笔迹选中', () => {
    const { layer, changes, paint, done } = setup()
    layer.setTool('brush')
    const hit = layer.hitTest!(100, 300)
    expect(hit?.drag).toBeDefined()
    // 单击不落点。
    layer.click({ x: 100, y: 300 })
    expect(layer.drawings()).toHaveLength(0)
    for (let x = 110; x <= 200; x += 10) hit!.drag!.move(x, 300 - (x - 100))
    expect(layer.drawings()).toHaveLength(0)
    expect(paint().some((call) => call.op === 'stroke' || call.op === 'fill')).toBe(true)
    hit!.drag!.end()
    const [brush] = layer.drawings()
    expect(brush.kind).toBe('brush')
    expect(brush.points.length).toBeGreaterThanOrEqual(10)
    expect(changes).toHaveLength(1)
    expect(done()).toBe(1)
    expect(layer.selection()).toEqual([brush.id])
  })

  it('画笔：Esc 取消按住画，什么也不落', () => {
    const { layer, paint } = setup()
    layer.setTool('highlighter')
    const hit = layer.hitTest!(100, 300)
    hit!.drag!.move(150, 250)
    hit!.drag!.cancel()
    expect(layer.drawings()).toHaveLength(0)
    expect(paint()).toHaveLength(3)
  })

  it('趋势线这类不是按住画的：按下不带 drag（按住拖仍是平移图表）', () => {
    const { layer } = setup()
    layer.setTool('trend-line')
    expect(layer.hitTest!(100, 300)?.drag).toBeUndefined()
  })
})

describe('Shift 点击测量（#687）', () => {
  // 读数框量字宽要画布；单测里没有 DOM，给一个量不了字的 document（同下面图片那一节）
  beforeEach(() => vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) }))
  afterEach(() => vi.unstubAllGlobals())

  const texts = (calls: Call[]) => calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))

  it('没拿工具时按住 Shift 单击开始量，再点一下结束：读数画在图上，不存进图形，下一次单击收掉', () => {
    const { layer, changes, paint, done } = setup()
    const empty = texts(paint())
    layer.setModifiers({ shift: true })
    expect(layer.click({ x: 100, y: 400 })).toBe(true)
    expect(layer.tool()).toBe('date-and-price-range')
    layer.setModifiers({ shift: false })
    layer.click({ x: 300, y: 380 })
    expect(layer.tool()).toBeNull()
    expect(done()).toBe(1)
    // 价格 100 → 120：价差 20.00（+20%），20 根
    const shown = texts(paint())
    expect(shown.length).toBeGreaterThan(empty.length)
    expect(shown.join(' ')).toContain('20.00')
    expect(layer.drawings()).toEqual([])
    expect(changes.every((drawings) => drawings.length === 0)).toBe(true)
    expect(layer.selection()).toEqual([])

    expect(layer.click({ x: 500, y: 200 })).toBe(true)
    expect(texts(paint())).toEqual(empty)
  })

  it('不按 Shift 单击空白什么也不开；Esc 也能收掉量好的', () => {
    const { layer, paint } = setup()
    expect(layer.click({ x: 100, y: 400 })).toBe(false)
    expect(layer.tool()).toBeNull()
    const empty = paint().filter((call) => call.op === 'fillText').length
    layer.setModifiers({ shift: true })
    layer.click({ x: 100, y: 400 })
    layer.setModifiers({ shift: false })
    layer.click({ x: 300, y: 380 })
    expect(layer.cancel()).toBe(true)
    expect(paint().filter((call) => call.op === 'fillText').length).toBe(empty)
  })

  it('量到一半按 Esc：放下测量，之后单击照常选中图形（#1228 审查）', () => {
    const { layer, done } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 300, y: 300 })
    const doneBefore = done()
    layer.select(null)
    layer.setModifiers({ shift: true })
    layer.click({ x: 150, y: 450 })
    layer.setModifiers({ shift: false })
    expect(layer.tool()).toBe('date-and-price-range')
    expect(layer.cancel()).toBe(true)
    expect(layer.tool()).toBeNull()
    expect(done()).toBe(doneBefore)
    layer.click({ x: 200, y: 300 })
    expect(layer.selection()).toEqual([layer.drawings()[0].id])
    expect(layer.drawings()).toHaveLength(1)
  })

  it('Shift 单击在图形上仍是加选，不开测量', () => {
    const { layer, paint } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 300, y: 300 })
    paint()
    layer.select(null)
    layer.setModifiers({ shift: true })
    layer.click({ x: 200, y: 300 })
    expect(layer.tool()).toBeNull()
    expect(layer.selection()).toEqual([layer.drawings()[0].id])
  })
})

describe('Shift 与 Ctrl', () => {
  const angleOf = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI

  it('Shift 落趋势线：角度是 45° 的倍数；不按 Shift 不是', () => {
    const free = setup()
    free.layer.setTool('trend-line')
    free.layer.click({ x: 100, y: 300 })
    free.layer.click({ x: 300, y: 180 })
    const [a, b] = free.layer.drawings()[0].points
    expect(Math.abs((angleOf(screenOf(a), screenOf(b)) / 45) % 1)).toBeGreaterThan(0.05)

    const { layer } = setup()
    layer.setModifiers({ shift: true })
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 300, y: 180 })
    const [p, q] = layer.drawings()[0].points
    const turns = angleOf(screenOf(p), screenOf(q)) / 45
    expect(Math.abs(turns - Math.round(turns))).toBeLessThan(0.01)
  })

  it('Shift 拖整体：只沿水平或竖直挪（取位移大的那一轴）', () => {
    const { layer, paint } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 300, y: 300 })
    paint()
    const before = layer.drawings()[0].points
    layer.setModifiers({ shift: true })
    const hit = layer.hitTest!(200, 300)
    hit!.drag!.move(260, 270)
    hit!.drag!.end()
    const after = layer.drawings()[0].points
    expect(after[0].price).toBe(before[0].price)
    expect(after[0].time).toBeGreaterThan(before[0].time)
  })

  it('Ctrl 整体拖单个图形：留下一份复制，原来的挪走；Esc 连复制一起撤销', () => {
    const { layer, paint } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 300, y: 300 })
    paint()
    const original = layer.drawings()[0]
    layer.setModifiers({ ctrl: true })
    const hit = layer.hitTest!(200, 300)
    hit!.drag!.move(200, 250)
    expect(layer.drawings()).toHaveLength(2)
    const [moved, copy] = layer.drawings()
    expect(copy.id).not.toBe(original.id)
    expect(copy.points).toEqual(original.points)
    expect(moved.id).toBe(original.id)
    expect(moved.points[0].price).toBe(250)
    hit!.drag!.cancel()
    expect(layer.drawings()).toEqual([original])
  })

  it('不按 Ctrl 拖不留复制', () => {
    const { layer, paint } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 300, y: 300 })
    paint()
    const hit = layer.hitTest!(200, 300)
    hit!.drag!.move(200, 250)
    hit!.drag!.end()
    expect(layer.drawings()).toHaveLength(1)
  })
})

describe('磁吸', () => {
  const priceAfterClick = (mode: 'off' | 'weak' | 'strong', mods: { shift?: boolean; ctrl?: boolean } = {}) => {
    const { layer } = setup()
    layer.setMagnet(mode)
    layer.setModifiers(mods)
    layer.setTool('horizontal-line')
    // 价格 250 的位置，离这根 K 线的最高价 110 差 140px。
    layer.click({ x: 100, y: 250 })
    return layer.drawings()[0].points[0].price
  }
  const priceNear = (mode: 'off' | 'weak' | 'strong') => {
    const { layer } = setup()
    layer.setMagnet(mode)
    layer.setTool('horizontal-line')
    // 价格 140，离最高价 110 只有 30px。
    layer.click({ x: 100, y: 360 })
    return layer.drawings()[0].points[0].price
  }

  it('关：落在点的位置；强：吸到最近的开高低收；弱：够近才吸', () => {
    expect(priceAfterClick('off')).toBe(250)
    expect(priceAfterClick('strong')).toBe(110)
    expect(priceAfterClick('weak')).toBe(250)
    expect(priceNear('weak')).toBe(110)
    expect(priceNear('off')).toBe(140)
  })

  it('弱磁吸的范围可调：半径 20 时离最高价 30px 不吸、15px 吸；半径 60 时 30px 也吸；强不看半径', () => {
    // 落点（x=100）的价格 = 500 - y；最高价 110 在 y=390。
    const priceAt = (y: number, mode: 'weak' | 'strong', radius?: number) => {
      const { layer } = setup()
      layer.setMagnet(mode, radius)
      layer.setTool('horizontal-line')
      layer.click({ x: 100, y })
      return layer.drawings()[0].points[0].price
    }
    expect(priceAt(360, 'weak', 20)).toBe(140)
    expect(priceAt(375, 'weak', 20)).toBe(110)
    expect(priceAt(360, 'weak', 60)).toBe(110)
    expect(priceAt(360, 'weak')).toBe(110)
    expect(priceAt(250, 'weak', 60)).toBe(250)
    expect(priceAt(250, 'strong', 20)).toBe(110)
    // 不合法的半径回到默认 50。
    expect(priceAt(360, 'weak', Number.NaN)).toBe(110)
    expect(priceAt(360, 'weak', -5)).toBe(110)
  })

  it('吸附到指标：开了才把主图叠加指标的值算进候选；离均线更近就吸均线，离开高低收更近仍吸开高低收；磁吸关着不起作用', () => {
    overlay = [200]
    try {
      // 落点价格 p 在 y = 500 - p；均线在 200（y=300），最高价 110（y=390）。
      const priceAt = (y: number, mode: 'off' | 'weak' | 'strong', on: boolean) => {
        const { layer } = setup()
        layer.setMagnet(mode)
        layer.setSnapToIndicators(on)
        layer.setTool('horizontal-line')
        layer.click({ x: 100, y })
        return layer.drawings()[0].points[0].price
      }
      expect(priceAt(310, 'strong', true)).toBe(200)
      expect(priceAt(310, 'strong', false)).toBe(110)
      expect(priceAt(380, 'strong', true)).toBe(110)
      // 弱磁吸：离均线 10px 在范围内才吸。
      expect(priceAt(310, 'weak', true)).toBe(200)
      expect(priceAt(250, 'weak', true)).toBe(250)
      expect(priceAt(310, 'off', true)).toBe(190)
    } finally {
      overlay = []
    }
  })

  it('Ctrl 反转：关时变强', () => {
    expect(priceAfterClick('off', { ctrl: true })).toBe(110)
    expect(priceAfterClick('strong', { ctrl: true })).toBe(250)
  })

  it('Shift 在落了第一个点之后临时关；第一个点本身仍吸', () => {
    const { layer } = setup()
    layer.setMagnet('strong')
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.setModifiers({ shift: true })
    layer.click({ x: 300, y: 300 })
    // 第一个点吸到 K 线价位；第二个点 Shift 关了磁吸，只受 45° 约束，不在 K 线价位上。
    const [first, second] = layer.drawings()[0].points
    expect([90, 100, 105, 110]).toContain(first.price)
    expect([90, 100, 105, 110]).not.toContain(second.price)
  })

  it('拖锚点吸磁：强磁吸把端点吸到 K 线价位', () => {
    const { layer, paint } = setup()
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 300 })
    layer.click({ x: 300, y: 300 })
    paint()
    layer.setMagnet('strong')
    const hit = layer.hitTest!(300, 300)
    hit!.drag!.move(400, 250)
    hit!.drag!.end()
    expect(layer.drawings()[0]?.points[1]?.price).toBe(110)
  })

  it('落点预览也吸上：预览与落下的位置一致', () => {
    const { layer, paint } = setup()
    layer.setMagnet('strong')
    layer.setTool('trend-line')
    layer.click({ x: 100, y: 380 })
    layer.hitTest!(300, 250)
    const strokes = paint().filter((call) => call.op === 'stroke').length
    expect(strokes).toBeGreaterThan(0)
  })
})

describe('多选', () => {
  function twoLines() {
    const env = setup()
    env.layer.setTool('horizontal-line', true)
    env.layer.click({ x: 100, y: 300 })
    env.layer.click({ x: 100, y: 200 })
    env.layer.setTool(null)
    env.paint()
    return env
  }

  it('Shift 或 Ctrl 点选加选，再点减选；点空白处取消，加选时点空白处保持', () => {
    const { layer, selections } = twoLines()
    const [low, high] = layer.drawings()
    layer.click({ x: 300, y: 300 })
    expect(layer.selection()).toEqual([low.id])
    layer.setModifiers({ shift: true })
    layer.click({ x: 300, y: 200 })
    expect(layer.selection()).toEqual([low.id, high.id])
    layer.click({ x: 300, y: 50 })
    expect(layer.selection()).toEqual([low.id, high.id])
    layer.setModifiers({ shift: false, ctrl: true })
    layer.click({ x: 300, y: 300 })
    expect(layer.selection()).toEqual([high.id])
    layer.setModifiers({ ctrl: false })
    layer.click({ x: 300, y: 50 })
    expect(layer.selection()).toEqual([])
    expect(selections.at(-1)).toEqual([])
  })

  it('多选后点其中一个（不按键）收成只选它', () => {
    const { layer } = twoLines()
    const [low, high] = layer.drawings()
    layer.select([low.id, high.id])
    layer.click({ x: 300, y: 200 })
    expect(layer.selection()).toEqual([high.id])
  })

  it('Ctrl 在空白处拖框：框住的加进选中，不按 Ctrl 空白处没有拖（照旧平移）', () => {
    const { layer } = twoLines()
    const [low, high] = layer.drawings()
    expect(layer.hitTest!(100, 250)).toBeNull()
    layer.setModifiers({ ctrl: true })
    // 只框住下面那条（y = 300）。
    const first = layer.hitTest!(50, 250)
    expect(first?.cursor).toBe('crosshair')
    first!.drag!.move(150, 320)
    first!.drag!.end()
    expect(layer.selection()).toEqual([low.id])
    // 再框住两条：加进选中，不重复。
    const second = layer.hitTest!(50, 180)
    second!.drag!.move(150, 320)
    second!.drag!.end()
    expect(layer.selection()).toEqual([low.id, high.id])
    // Esc 取消的框不改选中。
    layer.select(null)
    const third = layer.hitTest!(50, 180)
    third!.drag!.move(150, 320)
    third!.drag!.cancel()
    expect(layer.selection()).toEqual([])
  })

  it('原有的选中按开始拖时的算：悬停之后、按下之前清掉的选中不会被框选加回来', () => {
    const { layer } = twoLines()
    const [low, high] = layer.drawings()
    layer.select([high.id])
    layer.setModifiers({ ctrl: true })
    const hit = layer.hitTest!(50, 250) // 悬停时就拿到了拖动
    layer.select(null) // 按下之前 Esc 清掉选中
    hit!.drag!.move(150, 320)
    hit!.drag!.end()
    expect(layer.selection()).toEqual([low.id])
  })

  it('框选框拖动中画出来，松手就不画了', () => {
    const env = twoLines()
    env.layer.setModifiers({ ctrl: true })
    const hit = env.layer.hitTest!(50, 180)
    hit!.drag!.move(150, 320)
    const during = recorder()
    env.layer.draw!(scope(during.ctx))
    expect(during.calls.some((c) => c.op === 'strokeRect')).toBe(true)
    hit!.drag!.end()
    const after = recorder()
    env.layer.draw!(scope(after.ctx))
    expect(after.calls.some((c) => c.op === 'strokeRect')).toBe(false)
  })

  it('多选整体拖：每个都跟着挪；Esc 全部放回', () => {
    const { layer } = twoLines()
    const [low, high] = layer.drawings()
    layer.select([low.id, high.id])
    const hit = layer.hitTest!(300, 300)
    expect(hit?.cursor).toBe('move')
    hit!.drag!.move(300, 280)
    expect(layer.drawings().map((d) => d.points[0].price)).toEqual([220, 320])
    hit!.drag!.cancel()
    expect(layer.drawings().map((d) => d.points[0].price)).toEqual([200, 300])
    const again = layer.hitTest!(300, 300)
    again!.drag!.move(300, 280)
    again!.drag!.end()
    expect(layer.drawings().map((d) => d.points[0].price)).toEqual([220, 320])
  })

  it('批量删除：选中的一次都删（只存一次），锁定的留下', () => {
    const { layer, changes } = twoLines()
    const [low, high] = layer.drawings()
    layer.select([low.id, high.id])
    const count = changes.length
    expect(layer.removeSelected()).toBe(true)
    expect(layer.drawings()).toHaveLength(0)
    expect(changes).toHaveLength(count + 1)

    layer.setDrawings([low, high])
    layer.setDrawingLocked(high.id, true)
    layer.select([low.id, high.id])
    expect(layer.removeSelected()).toBe(true)
    expect(layer.drawings().map((d) => d.id)).toEqual([high.id])
  })

  it('Shift 整组拖：只沿位移大的那一轴挪', () => {
    const { layer } = twoLines()
    const [low, high] = layer.drawings()
    layer.select([low.id, high.id])
    layer.setModifiers({ shift: true })
    const hit = layer.hitTest!(300, 300)
    hit!.drag!.move(330, 295)
    hit!.drag!.end()
    // 位移 (30, -5)：只剩水平，价格不变。
    expect(layer.drawings().map((d) => d.points[0].price)).toEqual([200, 300])
    expect(layer.drawings()[0].points[0].time).toBeGreaterThan(low.points[0].time)
  })
})

describe('悬停、隐藏、锁定、按周期显示', () => {
  // 锚点是 Path2D，ctx 只收到 fill / stroke(path)：数它们就知道锚点画没画。
  const countOps = (calls: Call[], _op: string) =>
    calls.filter((call) => call.op === 'fill' || call.op === 'stroke').length

  function oneLine() {
    const env = setup()
    env.layer.setTool('trend-line')
    env.layer.click({ x: 100, y: 300 })
    env.layer.click({ x: 300, y: 300 })
    env.layer.cancel()
    env.paint()
    return env
  }

  it('悬停在没选中的图形上显示它的锚点，移开就收起', () => {
    const { layer, paint } = oneLine()
    const idle = countOps(paint(), 'arc')
    layer.hitTest!(200, 300)
    const over = countOps(paint(), 'arc')
    expect(over).toBeGreaterThan(idle)
    layer.hitTest!(200, 100)
    expect(countOps(paint(), 'arc')).toBe(idle)
  })

  it('锁定的图形悬停不显示锚点，选中后显示锁定锚点', () => {
    const { layer, paint } = oneLine()
    const [line] = layer.drawings()
    layer.setDrawingLocked(line.id, true)
    const idle = countOps(paint(), 'arc')
    layer.hitTest!(200, 300)
    expect(countOps(paint(), 'arc')).toBe(idle)
    layer.select(line.id)
    expect(countOps(paint(), 'arc')).toBeGreaterThan(idle)
  })

  it('单个隐藏：不画、点不中、选不中、选中的被取消；显示回来都恢复', () => {
    const { layer, paint, changes } = oneLine()
    const [line] = layer.drawings()
    layer.select(line.id)
    const shownCalls = paint().length
    layer.setDrawingHidden(line.id, true)
    expect(layer.drawings()[0].hidden).toBe(true)
    expect(changes.at(-1)?.[0].hidden).toBe(true)
    expect(layer.selection()).toEqual([])
    expect(paint().length).toBeLessThan(shownCalls)
    expect(layer.hitTest!(200, 300)).toBeNull()
    expect(layer.select(line.id)).toBe(false)
    layer.setDrawingHidden(line.id, false)
    expect(layer.hitTest!(200, 300)).not.toBeNull()
  })

  it('单个锁定：能选中，不能拖、不能删', () => {
    const { layer, paint } = oneLine()
    const [line] = layer.drawings()
    layer.setDrawingLocked(line.id, true)
    layer.select(line.id)
    paint()
    expect(layer.hitTest!(200, 300)?.drag).toBeUndefined()
    expect(layer.hitTest!(300, 300)?.drag).toBeUndefined()
    expect(layer.removeSelected()).toBe(false)
  })

  it('按周期显示：当前周期不在范围里的不画、点不中、退出选中', () => {
    const { layer, paint } = oneLine()
    const [line] = layer.drawings()
    layer.update({ ...line, visibility: { ...DEFAULT_VISIBILITY, minutes: { on: true, from: 5, to: 15 } } })
    layer.select(line.id)
    layer.setInterval('10')
    expect(layer.hitTest!(200, 300)).not.toBeNull()
    const shownCalls = paint().length
    layer.setInterval('30')
    expect(layer.selection()).toEqual([])
    expect(layer.hitTest!(200, 300)).toBeNull()
    expect(paint().length).toBeLessThan(shownCalls)
    layer.setInterval('1D')
    expect(layer.hitTest!(200, 300)).not.toBeNull()
    layer.setInterval(undefined)
    expect(layer.hitTest!(200, 300)).not.toBeNull()
  })
})

describe('文字、表格、图片', () => {
  afterEach(() => vi.unstubAllGlobals())
  // 文字类图形量字宽要用 document 的画布；Node 里给个量不出来的替身（画法退回按字数估宽），用完还原，免得漏给别的测试文件。
  const stubDocument = () => vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) })

  it('文字工具落点后请宿主开编辑框（落点位置），setText 写进图形', () => {
    const { layer, texts, changes } = setup()
    layer.setTool('text')
    layer.click({ x: 100, y: 300 })
    expect(texts).toHaveLength(1)
    expect(texts[0].at).toEqual({ x: 100, y: 300 })
    expect(texts[0].drawing.kind).toBe('text')
    expect(texts[0].created).toBe(true)
    layer.setText(texts[0].drawing.id, '你好')
    expect(layer.drawings()[0].text).toBe('你好')
    expect(changes.at(-1)?.[0].text).toBe('你好')
  })

  it('双击文字类图形请宿主开编辑框；不是文字类的不开', () => {
    stubDocument()
    const { layer, texts, paint } = setup()
    layer.setTool('text')
    layer.click({ x: 100, y: 300 })
    layer.setText(layer.drawings()[0].id, 'abc')
    texts.length = 0
    paint()
    expect(layer.doubleClick({ x: 101, y: 300 })).toBe(true)
    expect(texts).toHaveLength(1)
    expect(texts[0].created).toBe(false)
    layer.setTool('trend-line')
    layer.click({ x: 300, y: 100 })
    layer.click({ x: 500, y: 100 })
    paint()
    texts.length = 0
    expect(layer.doubleClick({ x: 400, y: 100 })).toBe(false)
    expect(texts).toHaveLength(0)
  })

  it('表格：点已选中表格的一格，那格成为活动格并请宿主开编辑框；tableOp 增删行列', () => {
    const { layer, tables, paint } = setup()
    layer.setTool('table')
    layer.click({ x: 100, y: 100 })
    const [table] = layer.drawings()
    expect(table.kind).toBe('table')
    paint()
    const rowsBefore = tableCells(layer.drawings()[0].style).length
    layer.click({ x: 150, y: 110 })
    expect(tables).toHaveLength(1)
    expect(tables[0].cell).toEqual([0, 0])
    expect(tables[0].box.width).toBeGreaterThan(0)
    expect(layer.tableState()).toMatchObject({ id: table.id, cell: [0, 0], editing: true })
    layer.setTableCellText(table.id, [0, 0], '甲')
    expect(tableCells(layer.drawings()[0].style)[0][0]).toBe('甲')
    layer.endTableEdit()
    expect(layer.tableState()?.editing).toBe(false)
    layer.tableOp(table.id, 'insert-row')
    expect(tableCells(layer.drawings()[0].style)).toHaveLength(rowsBefore + 1)
    layer.tableOp(table.id, 'remove-row')
    expect(tableCells(layer.drawings()[0].style)).toHaveLength(rowsBefore)
    layer.tableOp(table.id, 'insert-column')
    expect(tableCells(layer.drawings()[0].style)[0]).toHaveLength(4)
  })

  it('表格：openTableCell 把指定格设为活动格并请宿主开框（Tab 换格用）；没选中的表格不开', () => {
    const { layer, tables, paint } = setup()
    layer.setTool('table')
    layer.click({ x: 100, y: 100 })
    const [table] = layer.drawings()
    paint()
    layer.openTableCell(table.id, [1, 2])
    expect(tables.at(-1)?.cell).toEqual([1, 2])
    expect(layer.tableState()).toMatchObject({ id: table.id, cell: [1, 2], editing: true })
    layer.endTableEdit()
    layer.select(null)
    const opened = tables.length
    layer.openTableCell(table.id, [0, 0])
    expect(tables).toHaveLength(opened)
  })

  it('图片：addImage 落在窗格中心并选中；读不出来的图片图形会被删', async () => {
    const { layer, paint } = setup()
    const host = { requestUpdate() {} }
    layer.attached!(host)
    paint()
    cacheImage('ok.png', { url: 'blob:ok', width: 400, height: 200 })
    const id = layer.addImage({ name: 'ok.png', width: 400, height: 200 })
    expect(id).not.toBeNull()
    const [image] = layer.drawings()
    expect(image.kind).toBe('image')
    expect(image.image).toMatchObject({ name: 'ok.png' })
    expect(layer.selection()).toEqual([id])
    // 中心点在窗格中间：第 40 根、价格 300。
    expect(image.points[0]).toMatchObject({ time: timeOf(40), price: 300 })

    setImageReader(() => Promise.reject(new Error('没有这个文件')))
    layer.setDrawings([{ ...image, id: 'bad', image: { ...image.image!, name: 'bad.png' } }])
    paint()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(layer.drawings()).toHaveLength(0)
    layer.detached!()
  })

  it('锚定：切换后跟窗格位置走', () => {
    const { layer } = setup()
    layer.setTool('text')
    layer.click({ x: 100, y: 300 })
    const id = layer.drawings()[0].id
    expect(layer.toggleAnchored(id)).toBe(true)
    expect(layer.drawings()[0].anchored).toBeDefined()
    expect(layer.toggleAnchored(id)).toBe(true)
    expect(layer.drawings()[0].anchored).toBeUndefined()
  })
})

// 填充区与手指（上游 #30 #31 #32 #33 #35 #37 #39 #40）：照 lightweight-charts-drawing 的 manager 行为，改成引擎的 hitTest / drag / click。
describe('填充区是背景命中', () => {
  /** 趋势线（120, 250）→（280, 250）在带填充的矩形（100, 200）→（300, 300）底下，矩形后加、在上面。 */
  function scene(fill = true) {
    const s = setup()
    const line = s.layer.add({
      kind: 'trend-line',
      points: [
        { time: timeOf(12), price: 250 },
        { time: timeOf(28), price: 250 },
      ],
    })
    const rect = s.layer.add({
      kind: 'rectangle',
      points: [
        { time: timeOf(10), price: 300 },
        { time: timeOf(30), price: 200 },
      ],
      style: { ...defaultStyleFor('rectangle'), fillBackground: fill },
    })
    s.paint()
    return { ...s, line, rect }
  }

  it('鼠标按在没选中矩形的填充上：不命中（图表平移），不选中；手指算命中', () => {
    const { layer, rect } = scene()
    // (150, 275) 离趋势线与矩形下边都有 25px，离手柄更远，在手指的 22px 范围外。
    expect(layer.hitTest!(150, 275)).toBeNull()
    expect(layer.click({ x: 150, y: 275 })).toBe(false)
    expect(layer.selection()).toEqual([])
    expect(layer.hitTest!(150, 275, 'pen')).toBeNull()
    expect(layer.hitTest!(150, 275, 'touch')?.id).toBe(`${DRAWING_HIT}${rect}`)
    layer.click({ x: 150, y: 275 }, 'touch')
    expect(layer.selection()).toEqual([rect])
  })

  it('矩形盖住趋势线：点趋势线选中的是趋势线', () => {
    const { layer, line } = scene()
    layer.click({ x: 200, y: 250 })
    expect(layer.selection()).toEqual([line])
  })

  it('没开背景：内部不命中（手指也是），边框照旧命中', () => {
    const { layer, rect } = scene(false)
    expect(layer.hitTest!(150, 275, 'touch')).toBeNull()
    expect(layer.hitTest!(150, 300)?.id).toBe(`${DRAWING_HIT}${rect}`)
  })

  it('已选中的矩形：填充算本体，按下就是整体拖动', () => {
    const { layer, rect } = scene()
    layer.select(rect)
    const hit = layer.hitTest!(150, 275)
    expect(hit?.id).toBe(`${DRAWING_HIT}${rect}`)
    expect(hit?.cursor).toBe('move')
    hit!.drag!.move(170, 275)
    hit!.drag!.end()
    expect(layer.drawings().find((d) => d.id === rect)!.points[0].time).toBe(timeOf(12))
  })
})

describe('手指与笔', () => {
  function lineScene() {
    const s = setup()
    // 趋势线 (100, 200) → (300, 300)：y = 500 − 价格，价格 300 → y 200。
    const id = s.layer.add({
      kind: 'trend-line',
      points: [
        { time: timeOf(10), price: 300 },
        { time: timeOf(30), price: 200 },
      ],
    })
    s.paint()
    return { ...s, id }
  }

  it('按在没选中的线上：手指不扣住图表（没有 drag），点一下才选中；鼠标同样', () => {
    const { layer, id } = lineScene()
    expect(layer.hitTest!(200, 250, 'touch')).toEqual({ id: `${DRAWING_HIT}${id}`, cursor: 'pointer' })
    // 连它的手柄：手指也只是点选，鼠标一按就能拖手柄。
    expect(layer.hitTest!(100, 200, 'touch')?.drag).toBeUndefined()
    expect(layer.hitTest!(100, 200)?.drag).toBeDefined()
    layer.click({ x: 200, y: 250 }, 'touch')
    expect(layer.selection()).toEqual([id])
    // 选中之后手指按下就拖。
    expect(layer.hitTest!(200, 250, 'touch')?.drag).toBeDefined()
  })

  it('命中范围：离线 14px 鼠标够不到，手指与笔够得到', () => {
    const { layer, id } = lineScene()
    const far = { x: 200 - 0.4472 * 14, y: 250 + 0.8944 * 14 }
    expect(layer.hitTest!(far.x, far.y)).toBeNull()
    expect(layer.hitTest!(far.x, far.y, 'touch')?.id).toBe(`${DRAWING_HIT}${id}`)
    expect(layer.hitTest!(far.x, far.y, 'pen')?.id).toBe(`${DRAWING_HIT}${id}`)
    const out = { x: 200 - 0.4472 * 30, y: 250 + 0.8944 * 30 }
    expect(layer.hitTest!(out.x, out.y, 'touch')).toBeNull()
  })

  it('鼠标够得到的图形优先于只有宽范围够得到的', () => {
    const s = setup()
    const under = s.layer.add({ kind: 'horizontal-line', points: [{ time: timeOf(10), price: 300 }] })
    const top = s.layer.add({ kind: 'horizontal-line', points: [{ time: timeOf(10), price: 284 }] })
    s.paint()
    // y 200 是下面那条，y 216 是上面那条（离下面那条 16，离上面那条 0）。
    expect(s.layer.hitTest!(300, 201, 'touch')?.id).toBe(`${DRAWING_HIT}${under}`)
    expect(s.layer.hitTest!(300, 207.5, 'touch')?.id).toBe(`${DRAWING_HIT}${top}`)
  })

  it('放置：多点工具第一点落在按下处，第二点落在抬起处（点一下也算），点一下的单击不再落点', () => {
    const { layer, done } = setup()
    layer.setTool('trend-line')
    const first = layer.hitTest!(100, 380, 'touch')!
    expect(first.drag?.releases).toBe(true)
    first.drag!.press!()
    first.drag!.end(100, 380)
    expect(layer.drawings()).toHaveLength(0)
    // 第二下：按下时什么也不落，预览跟手指；抬起处落点。
    const second = layer.hitTest!(300, 300, 'touch')!
    second.drag!.press!()
    expect(layer.drawings()).toHaveLength(0)
    second.drag!.move(320, 290)
    second.drag!.end(320, 290)
    expect(done()).toBe(1)
    const [line] = layer.drawings()
    expect(line.points.map((p) => p.time)).toEqual([timeOf(10), timeOf(32)])
    expect(line.points.map((p) => p.price)).toEqual([120, 210])
  })

  it('放置：单点工具落在抬起处；鼠标仍是单击落点、没有 drag', () => {
    const { layer } = setup()
    layer.setTool('horizontal-line')
    const hit = layer.hitTest!(100, 300, 'touch')!
    hit.drag!.press!()
    expect(layer.drawings()).toHaveLength(0)
    hit.drag!.end(100, 250)
    expect(layer.drawings()[0].points[0].price).toBe(250)
    layer.setTool('horizontal-line')
    expect(layer.hitTest!(100, 300)?.drag).toBeUndefined()
  })

  it('第二根手指取消没画完的图，工具仍拿着', () => {
    const { layer, changes } = setup()
    layer.setTool('trend-line')
    const hit = layer.hitTest!(100, 380, 'touch')!
    hit.drag!.press!()
    expect(hit.drag!.cancelOnSecondFinger).toBe(true)
    hit.drag!.cancel()
    expect(layer.tool()).toBe('trend-line')
    expect(changes).toHaveLength(0)
    // 重新来：第一点还是落在按下处，说明 pending 清掉了。
    const again = layer.hitTest!(200, 350, 'touch')!
    again.drag!.press!()
    again.drag!.end(200, 350)
    const next = layer.hitTest!(300, 300, 'touch')!
    next.drag!.press!()
    next.drag!.end(300, 300)
    expect(layer.drawings()[0].points.map((p) => p.time)).toEqual([timeOf(20), timeOf(30)])
  })

  it('被系统打断（pointercancel）只是这一下不落点，已落的第一点留着；抬起在窗格外也不落点', () => {
    const { layer, done } = setup()
    layer.setTool('trend-line')
    const first = layer.hitTest!(100, 380, 'touch')!
    first.drag!.press!()
    first.drag!.end(100, 380)
    // 第二下被打断：drag 有 interrupt，打断后没画出图，第一点还在。
    const second = layer.hitTest!(300, 300, 'touch')!
    expect(second.drag!.interrupt).toBeTypeOf('function')
    second.drag!.press!()
    second.drag!.move(320, 290)
    second.drag!.interrupt!()
    expect(layer.drawings()).toHaveLength(0)
    // 抬起在窗格外（右侧价格轴上）：不落点。
    const outside = layer.hitTest!(300, 300, 'touch')!
    outside.drag!.press!()
    outside.drag!.end(830, 290)
    expect(layer.drawings()).toHaveLength(0)
    // 抬起在窗格下方（时间轴上）同样不落。
    const below = layer.hitTest!(300, 300, 'touch')!
    below.drag!.press!()
    below.drag!.end(320, 430)
    expect(layer.drawings()).toHaveLength(0)
    // 再来一下落在窗格里：用的还是最早那个第一点。
    const again = layer.hitTest!(300, 300, 'touch')!
    again.drag!.press!()
    again.drag!.end(320, 290)
    expect(done()).toBe(1)
    expect(layer.drawings()[0].points.map((p) => p.time)).toEqual([timeOf(10), timeOf(32)])
  })

  it('长按（按住超过 240ms）：手指与笔点在图形上不选中，点在空白处照旧取消选中；鼠标不看时长', () => {
    const { layer, id } = lineScene()
    expect(layer.click({ x: 200, y: 250 }, 'touch', 500)).toBe(false)
    expect(layer.selection()).toEqual([])
    expect(layer.click({ x: 200, y: 250 }, 'pen', 500)).toBe(false)
    expect(layer.selection()).toEqual([])
    expect(layer.click({ x: 200, y: 250 }, 'touch', 240)).toBe(true)
    expect(layer.selection()).toEqual([id])
    layer.select(null)
    expect(layer.click({ x: 200, y: 250 }, 'mouse', 900)).toBe(true)
    expect(layer.selection()).toEqual([id])
    // 选中着，长按空白处：取消选中（上游按下当下就取消，不看时长）。
    expect(layer.click({ x: 600, y: 60 }, 'touch', 900)).toBe(true)
    expect(layer.selection()).toEqual([])
  })
})

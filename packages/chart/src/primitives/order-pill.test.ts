// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { priceLine } from './price-line'
import { PILL } from './order-pill'
import { hitPrimitives } from './primitive'
import { PriceScale } from '../model/price-scale'
import type { Frame } from '../render/frame'
import { drawMain } from '../render/main-layer'
import { drawOverlay } from '../render/overlay-layer'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar } from '../model/types'

type Call = { op: string; args: unknown[]; stroke?: unknown; fill?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args, stroke: target.strokeStyle, fill: target.fillStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const bars: Bar[] = [
  { time: 0, open: 100, high: 110, low: 95, close: 108, volume: 10 },
  { time: 60_000, open: 108, high: 109, low: 90, close: 92, volume: 30 },
]

function frame(primitives: Frame['primitives']): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    maxima: 'off',
    lastPrice: { ...DEFAULT_OPTIONS.lastPrice, line: false, label: 'off' },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(300)
  price.autoFit(90, 110, 100)
  return {
    bars,
    time,
    price,
    options,
    precision: 2,
    now: 0,
    layout: {
      width: 460,
      height: 328,
      paneWidth: 400,
      paneHeight: 300,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
    primitives,
  }
}

const pill = (extra: Parameters<typeof priceLine>[0] extends infer T ? Partial<T> : never = {}) =>
  priceLine({
    price: 100,
    color: '#00aa55',
    id: 'order-1',
    tag: true,
    tagStyle: 'pill',
    title: '买 限价',
    body: '0.01',
    closable: true,
    draggable: true,
    ...extra,
  })
const xs = Array.from({ length: 400 }, (_, x) => x)
const idsAt = (line: ReturnType<typeof priceLine>, y: number) =>
  new Set(xs.map((x) => line.primitive.hitTest!(x, y)?.id ?? null))

describe('委托药丸（照 TradingView 2026-12 版图上的委托）', () => {
  it('同价时后挂的草稿横线不抢前一张委托的 ×，按钮外仍按原顺序拖动草稿', () => {
    const order = pill({ alwaysShowClose: true })
    const ticket = pill({ id: 'ticket', tagShift: 48, closable: false })
    const primitives = [order.primitive, ticket.primitive]
    const view = frame(primitives)
    drawMain(recorder().ctx, view)
    const y = view.price.yOf(100)
    const x = xs.find((x) => order.primitive.hitTest!(x, y)?.id === 'order-1:close')! + PILL.cancel / 2
    expect(hitPrimitives(primitives, 'main', x, y)?.id).toBe('order-1:close')
    expect(hitPrimitives(primitives, 'main', x - PILL.cancel, y)?.id).toBe('ticket')
    expect(hitPrimitives(primitives, 'main', x - PILL.cancel, y)?.drag).toBeDefined()
    const top = { layer: 'top', hitTest: () => ({ id: 'top' }) } as const
    expect(hitPrimitives([top, ...primitives], 'main', x, y)?.id).toBe('top')
  })

  it('工作台委托首帧有可直接点击的 ×，拖动区仍可拖，待确认与只读时不能撤单', () => {
    const line = pill({ alwaysShowClose: true, tagShift: 20 })
    const view = frame([line.primitive])
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    const y = view.price.yOf(100) + 20
    const close = xs.find((x) => line.primitive.hitTest!(x, y)?.id === 'order-1:close')
    expect(close).toBeDefined()
    const cx = close! + PILL.cancel / 2
    expect(line.primitive.hitTest!(cx, y)).toEqual({ id: 'order-1:close', cursor: 'pointer', part: 'button' })
    expect(line.primitive.hitTest!(cx + PILL.cancel, y)?.drag).toBeDefined()
    expect(calls.some((call) => call.op === 'arc' && call.args[0] === cx && call.args[2] === PILL.cancel / 2)).toBe(
      true,
    )
    // × 是两条相交的斜线，不是普通的悬停减号。
    const strokes = calls.filter(
      (call) => call.op === 'lineTo' && Math.abs(Number(call.args[0]) - cx) < PILL.cancel / 2,
    )
    expect(strokes.some((call) => Number(call.args[1]) < y)).toBe(true)
    expect(strokes.some((call) => Number(call.args[1]) > y)).toBe(true)
    line.applyOptions({ buttons: [{ key: 'confirm', icon: 'confirm' }] })
    // 确认按钮刚接管、还没重绘，上一帧的撤单命中也应失效。
    expect(idsAt(line, y).has('order-1:close')).toBe(false)
    drawMain(ctx, view)
    expect(idsAt(line, y).has('order-1:close')).toBe(false)
    line.applyOptions({ buttons: [], closable: false })
    drawMain(ctx, view)
    expect(idsAt(line, y).has('order-1:close')).toBe(false)
  })

  it('空心药丸写「数量 │ 名字」，尖头朝价格轴、离轴留出把手点的位置；价格轴上不再写名字', () => {
    const line = pill()
    const { ctx, calls } = recorder()
    const view = frame([line.primitive])
    drawMain(ctx, view)
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toEqual(expect.arrayContaining(['0.01', '买 限价', '100.00']))
    const y = view.price.yOf(100)
    // 尖头：外框有一段落在线的高度上、x 是药丸的最右边（窗格宽 400 − 44）
    const tip = calls.find((call) => call.op === 'lineTo' && call.args[0] === 400 - PILL.rightGap)
    expect(tip).toBeDefined()
    expect(Math.abs((tip!.args[1] as number) - Math.round(y - PILL.height / 2) - PILL.height / 2)).toBeLessThanOrEqual(
      1,
    )
    // 平时没有 ⊖：药丸左边不命中撤单
    expect(idsAt(line, y).has('order-1:close')).toBe(false)
    expect(idsAt(line, y).has('order-1')).toBe(true)
  })

  it('悬停 120ms 露出握把、⊖ 与线上的把手点：露的过程中一直续帧，露完停；⊖ 命中「id:close」', () => {
    const line = pill()
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    line.primitive.hoverChanged!('order-1')
    view.now = 0
    drawMain(recorder().ctx, view)
    expect(line.primitive.animating!(60)).toBe(true)
    view.now = 200
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(line.primitive.animating!(200)).toBe(false)
    const y = view.price.yOf(100)
    expect(idsAt(line, y).has('order-1:close')).toBe(true)
    // 把手点：线上的实心圆，在药丸与价格轴之间
    const dot = calls.find((call) => call.op === 'arc' && call.args[0] === 400 - PILL.dotFromRight)
    expect(dot).toBeDefined()
  })

  it('改价待定：⟲ ✓ 两颗圆钮命中「id:revert」「id:confirm」，没有 ⊖；新钮按弹簧弹出来', () => {
    const line = pill()
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    line.applyOptions({
      buttons: [
        { key: 'revert', icon: 'revert' },
        { key: 'confirm', icon: 'confirm' },
      ],
      tagDashed: true,
    })
    view.now = 0
    drawMain(recorder().ctx, view)
    expect(line.primitive.animating!(16)).toBe(true)
    // 弹簧（snappy）约 0.3 秒停稳：按 60 帧走 0.6 秒
    for (let now = 16; now <= 600; now += 16) {
      view.now = now
      drawMain(recorder().ctx, view)
    }
    expect(line.primitive.animating!(600)).toBe(false)
    line.primitive.hoverChanged!('order-1')
    const ids = idsAt(line, view.price.yOf(100))
    expect(ids.has('order-1:revert')).toBe(true)
    expect(ids.has('order-1:confirm')).toBe(true)
    expect(ids.has('order-1:close')).toBe(false)
  })

  it('撤销窗口到点、指针还在药丸上：⟲ 收起的地方不变成 ⊖（点晚了不会撤单）；指针离开一次再回来才露 ⊖', () => {
    const line = pill({ buttons: [{ key: 'revert', icon: 'revert' }] })
    const view = frame([line.primitive])
    line.primitive.hoverChanged!('order-1:revert')
    view.now = 0
    drawMain(recorder().ctx, view)
    const y = view.price.yOf(100)
    const revertX = xs.find((x) => line.primitive.hitTest!(x, y)?.id === 'order-1:revert')!
    line.applyOptions({ buttons: [] })
    view.now = 500
    drawMain(recorder().ctx, view)
    expect(line.primitive.hitTest!(revertX, y)?.id).not.toBe('order-1:close')
    expect(idsAt(line, y).has('order-1:close')).toBe(false)
    line.primitive.hoverChanged!(null)
    line.primitive.hoverChanged!('order-1')
    view.now = 1000
    drawMain(recorder().ctx, view)
    expect(idsAt(line, y).has('order-1:close')).toBe(true)
  })

  it('虚线小块（TP 在上、SL 在下）悬停才露，按住是把手：线不动，事件带 handle，拖的时候从药丸拉一条竖的虚线到它', () => {
    const line = pill({
      ghosts: [
        { key: 'tp', text: 'TP', color: '#00ffaa', at: 'above' },
        { key: 'sl', text: 'SL', color: '#ff0000', at: 'below' },
      ],
    })
    const events: { phase: string; price: number; handle?: string }[] = []
    line.subscribeDrag((event) => events.push(event))
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    const y = view.price.yOf(100)
    const above = y - PILL.height / 2 - PILL.ghostGap - PILL.ghostHeight / 2
    const below = y + PILL.height / 2 + PILL.ghostGap + PILL.ghostHeight / 2
    expect(idsAt(line, above).has('order-1:tp')).toBe(false)
    line.primitive.hoverChanged!('order-1')
    expect(idsAt(line, above).has('order-1:tp')).toBe(true)
    expect(idsAt(line, below).has('order-1:sl')).toBe(true)
    // 药丸与小块之间那几像素：悬停时算在小块里，从药丸往上挪不会掉出悬停
    const gap = y - PILL.height / 2 - PILL.ghostGap / 2
    expect(idsAt(line, gap).has('order-1:tp')).toBe(true)
    // 斜着挪：药丸右半边上方那几像素也算（不只小块正上下那一窄条）
    const ghostRight = Math.max(...xs.filter((x) => line.primitive.hitTest!(x, above)?.id === 'order-1:tp'))
    expect(idsAt(line, gap).has(null)).toBe(true)
    expect(line.primitive.hitTest!(ghostRight + 10, gap)?.id).toBe('order-1:tp')
    expect(idsAt(line, y + PILL.height / 2 + PILL.ghostGap / 2).has('order-1:sl')).toBe(true)
    const x = xs.find((item) => line.primitive.hitTest!(item, above)?.id === 'order-1:tp')!
    const hit = line.primitive.hitTest!(x, above)!
    hit.drag!.move(x, view.price.yOf(104))
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(line.options().price).toBe(100)
    // 竖的虚线：同一个 x 上从药丸顶边到拖到的那一块
    const verticals = calls.filter(
      (call, i) => call.op === 'lineTo' && calls[i - 1]?.op === 'moveTo' && calls[i - 1].args[0] === call.args[0],
    )
    expect(verticals.length).toBeGreaterThan(0)
    hit.drag!.end()
    expect(events.map((event) => [event.phase, event.handle])).toEqual([
      ['start', 'tp'],
      ['move', 'tp'],
      ['end', 'tp'],
    ])
  })

  it('不透明度变了按悬停的曲线淡过去（120ms），不是一下跳到', () => {
    const line = pill()
    const view = frame([line.primitive])
    view.now = 0
    drawMain(recorder().ctx, view)
    line.applyOptions({ opacity: 0.55 })
    view.now = 0
    drawMain(recorder().ctx, view)
    expect(line.primitive.animating!(60)).toBe(true)
    expect(line.primitive.animating!(130)).toBe(false)
  })

  it('十字线穿过悬停、拖着的药丸时让开（照 TradingView）：药丸那一块从十字线的画区里挖掉；平时照画', () => {
    const line = pill()
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    const y = view.price.yOf(100)
    const clips = () => {
      const { ctx, calls } = recorder()
      drawOverlay(ctx, view, { index: 1, y })
      return { clip: calls.filter((call) => call.op === 'clip' && call.args[0] === 'evenodd'), calls }
    }
    expect(clips().clip).toHaveLength(0)
    line.primitive.hoverChanged!('order-1')
    view.now = 200
    drawMain(recorder().ctx, view)
    const hovered = clips()
    expect(hovered.clip).toHaveLength(1)
    const top = Math.round(y - PILL.height / 2)
    const gap = hovered.calls.find((call) => call.op === 'rect' && call.args[1] === top && call.args[3] === PILL.height)
    expect(gap).toBeDefined()
    // 挖掉的一块从 ⊖ 的左边到尖头
    expect((gap!.args[0] as number) + (gap!.args[2] as number)).toBe(400 - PILL.rightGap)
    expect(gap!.args[0] as number).toBeLessThan(400 - PILL.rightGap - 40)
    line.primitive.hoverChanged!(null)
    const hit = line.primitive.hitTest!(
      xs.find((x) => line.primitive.hitTest!(x, y)?.id === 'order-1')!,
      y,
    )!
    hit.drag!.move(0, view.price.yOf(104))
    drawMain(recorder().ctx, view)
    expect(clips().clip).toHaveLength(1)
    hit.drag!.end()
    drawMain(recorder().ctx, view)
    expect(clips().clip).toHaveLength(0)
  })
})

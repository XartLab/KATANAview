import { hitPrimitives } from './primitive'
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { priceLine } from './price-line'
import { PriceScale } from '../model/price-scale'
import type { Frame } from '../render/frame'
import { drawMain } from '../render/main-layer'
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

const strokes = (calls: Call[], color: string) => calls.filter((call) => call.op === 'stroke' && call.stroke === color)
const dashes = (calls: Call[]) =>
  calls.filter((call) => call.op === 'setLineDash' && (call.args[0] as number[]).length > 0).map((call) => call.args[0])

describe('价格线（照 lightweight-charts 的 createPriceLine）', () => {
  it('横线画在给的价格上，价格轴上带名字的标签', () => {
    const line = priceLine({ price: 100, color: '#ff00aa', title: '委托' })
    const { ctx, calls } = recorder()
    const view = frame([line.primitive])
    drawMain(ctx, view)
    expect(strokes(calls, '#ff00aa')).toHaveLength(1)
    const y = calls.find((call) => call.op === 'moveTo' && call.args[0] === 0)!.args[1] as number
    expect(Math.abs(y - view.price.yOf(100))).toBeLessThanOrEqual(1)
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toEqual(expect.arrayContaining(['委托', '100.00']))
  })

  it('线型：实线没有虚线段，虚线、点线各有自己的间隔；线和标签可分别关掉', () => {
    const draw = (patch: Parameters<typeof priceLine>[0]) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame([priceLine(patch).primitive]))
      return calls
    }
    expect(dashes(draw({ price: 100, color: '#ff00aa', lineStyle: 'solid' }))).toHaveLength(0)
    const dashed = dashes(draw({ price: 100, color: '#ff00aa', lineStyle: 'dashed' }))
    const dotted = dashes(draw({ price: 100, color: '#ff00aa', lineStyle: 'dotted' }))
    expect(dashed).toHaveLength(1)
    expect(dotted).toHaveLength(1)
    expect(dashed[0]).not.toEqual(dotted[0])
    expect(strokes(draw({ price: 100, color: '#ff00aa', lineVisible: false }), '#ff00aa')).toHaveLength(0)
    const hidden = draw({ price: 100, color: '#ff00aa', axisLabelVisible: false, title: '委托' })
    expect(hidden.filter((call) => call.op === 'fillText').map((call) => call.args[0])).not.toContain('委托')
  })

  it('改选项后按新的画；给了 id 的线在 4px 内能命中', () => {
    const line = priceLine({ price: 100, color: '#ff00aa', id: 'order-1' })
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    const y = view.price.yOf(100)
    expect(line.primitive.hitTest!(50, y + 3)).toEqual({ id: 'order-1', cursor: 'pointer' })
    expect(line.primitive.hitTest!(50, y + 8)).toBeNull()
    line.applyOptions({ price: 95, color: '#00ffaa' })
    expect(line.options().price).toBe(95)
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(strokes(calls, '#00ffaa')).toHaveLength(1)
    expect(priceLine({ price: 100, color: '#ff00aa' }).primitive.hitTest!(50, y)).toBeNull()
  })

  it('开了 draggable 的线能拖：线跟着指针走、价格按图的精度取整；松手报新价，取消放回原处；没挪过不算拖', () => {
    const line = priceLine({ price: 100, color: '#ff00aa', id: 'alert-1', draggable: true })
    const events: { phase: string; price: number }[] = []
    line.subscribeDrag((event) => events.push(event))
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    const hit = line.primitive.hitTest!(50, view.price.yOf(100))!
    expect(hit).toMatchObject({ id: 'alert-1', cursor: 'ns-resize' })
    hit.drag!.end()
    expect(events).toEqual([])
    hit.drag!.move(50, view.price.yOf(104.123))
    hit.drag!.move(50, view.price.yOf(106))
    expect(line.options().price).toBe(106)
    hit.drag!.end()
    expect(events.map((event) => event.phase)).toEqual(['start', 'move', 'move', 'end'])
    expect(events[1].price).toBeCloseTo(104.12, 2)
    expect(events.at(-1)).toEqual({ phase: 'end', price: 106 })
    // 再拖一次，取消：放回 106。
    hit.drag!.move(50, view.price.yOf(98))
    hit.drag!.cancel()
    expect(line.options().price).toBe(106)
    expect(events.at(-1)).toEqual({ phase: 'cancel', price: 106 })
    // 没开 draggable 的只能点（不带 drag）。
    const plain = priceLine({ price: 100, color: '#ff00aa', id: 'x' })
    drawMain(recorder().ctx, frame([plain.primitive]))
    expect(plain.primitive.hitTest!(50, view.price.yOf(100))).toEqual({ id: 'x', cursor: 'pointer' })
  })

  it('标签条：名字、第二段字、✕ 都画在线上；✕ 命中的 id 是「id:close」，其余部分按线算（能拖就能拖）', () => {
    const line = priceLine({
      price: 100,
      color: '#ff00aa',
      id: 'order-1',
      tag: true,
      title: '限价 买',
      body: '0.5',
      closable: true,
      draggable: true,
    })
    const { ctx, calls } = recorder()
    const view = frame([line.primitive])
    drawMain(ctx, view)
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toEqual(expect.arrayContaining(['限价 买', '0.5']))
    // ✕ 是两笔斜线
    expect(calls.filter((call) => call.op === 'stroke').length).toBeGreaterThanOrEqual(3)
    const y = view.price.yOf(100)
    // 画测量用的字宽是 6px 一个字：名字 4 个字 + 留白 = 36，第二段 3 个字 = 3 * 6 ... 标签条从 44 起，宽 36 + 24 + 18，✕ 在最后 18px。
    const left = 44
    const width = '限价 买'.length * 6 + 12 + ('0.5'.length * 6 + 12) + 18
    const close = line.primitive.hitTest!(left + width - 9, y)
    expect(close).toEqual({ id: 'order-1:close', cursor: 'pointer' })
    expect(line.primitive.hitTest!(left + 10, y)).toMatchObject({ id: 'order-1', cursor: 'ns-resize' })
    // 标签条不是线：离线 8px 的标签条外面什么也没有
    expect(line.primitive.hitTest!(left + width + 40, y + 8)).toBeNull()
    // 没开 closable 就没有 ✕ 的命中
    const plain = priceLine({ price: 100, color: '#ff00aa', id: 'p', tag: true, title: '仓位', body: '+1.5' })
    drawMain(recorder().ctx, frame([plain.primitive]))
    expect(plain.primitive.hitTest!(left + 10, y)).toEqual({ id: 'p', cursor: 'pointer' })
    // 没开 tag 不画标签条，文字只有价格轴标签那一份
    const bare = recorder()
    drawMain(
      bare.ctx,
      frame([priceLine({ price: 100, color: '#ff00aa', id: 'b', title: '仓位', body: '+1.5' }).primitive]),
    )
    expect(bare.calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).not.toContain('+1.5')
  })

  it("draggable 给 'out'：线自己不动，只把拖到的价报给宿主；松手报最后到的价，取消报原价", () => {
    const line = priceLine({ price: 100, color: '#ff00aa', id: 'position', draggable: 'out' })
    const events: { phase: string; price: number }[] = []
    line.subscribeDrag((event) => events.push(event))
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    const hit = line.primitive.hitTest!(50, view.price.yOf(100))!
    hit.drag!.move(50, view.price.yOf(104))
    hit.drag!.move(50, view.price.yOf(107))
    expect(line.options().price).toBe(100)
    hit.drag!.end()
    expect(events).toEqual([
      { phase: 'start', price: 100 },
      { phase: 'move', price: expect.closeTo(104, 1) },
      { phase: 'move', price: expect.closeTo(107, 1) },
      { phase: 'end', price: expect.closeTo(107, 1) },
    ])
    hit.drag!.move(50, view.price.yOf(95))
    hit.drag!.cancel()
    expect(line.options().price).toBe(100)
    expect(events.at(-1)).toEqual({ phase: 'cancel', price: 100 })
  })

  it('标签条靠右（tagAlign right）：贴着右侧价格轴，左边的小块能点的命中「线 id:key」，占位的块不能点也不能拖', () => {
    const line = priceLine({
      price: 100,
      color: '#ff00aa',
      id: 'position',
      draggable: 'out',
      tag: true,
      title: '多 1',
      body: '+5',
      closable: true,
      tagAlign: 'right',
      chips: [
        { key: 'reverse', icon: 'reverse', color: '#ff00aa', interactive: true },
        { key: 'tp', text: 'TP', color: '#00ffaa', dashed: true },
      ],
    })
    const { ctx, calls } = recorder()
    const view = frame([line.primitive])
    drawMain(ctx, view)
    const y = view.price.yOf(100)
    const at = (x: number) => line.primitive.hitTest!(x, y)
    const xs = Array.from({ length: 400 }, (_, x) => x)
    const reverse = xs.filter((x) => at(x)?.id === 'position:reverse')
    const close = xs.filter((x) => at(x)?.id === 'position:close')
    const blocked = xs.filter((x) => at(x) === null)
    // 反手钮在最左，占位的 TP 块（不能点、不能拖，挡住线）紧跟着，然后是标签条；✕ 紧贴右端，离窗格右边 36px
    expect(reverse.length).toBeGreaterThan(10)
    expect(blocked[0] - reverse.at(-1)!).toBeLessThanOrEqual(5)
    expect(blocked[0] - reverse.at(-1)!).toBeGreaterThanOrEqual(4)
    expect(close.at(-1)).toBeGreaterThanOrEqual(400 - 36 - 2)
    expect(close.at(-1)).toBeLessThanOrEqual(400 - 36)
    expect(at(close.at(-1)! + 20)).toMatchObject({ id: 'position', cursor: 'ns-resize' })
    // 点线 / 虚线：占位块画成虚线
    expect(calls.some((call) => call.op === 'setLineDash' && (call.args[0] as number[]).length === 2)).toBe(true)
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toEqual(
      expect.arrayContaining(['TP', '多 1', '+5']),
    )
    // 名字只在标签条里写一次：轴上的价格标签不带名字（带了会向左伸出来盖住 ✕）
    expect(calls.filter((call) => call.op === 'fillText' && call.args[0] === '多 1')).toHaveLength(1)
  })
  it('tagOffset 把靠右的标签条往左挪；tagClickable 点名字块与第二段命中「线 id:tag」，仍能拖；tagBackground 是第二段的底色', () => {
    const make = (extra: Record<string, unknown>) =>
      priceLine({
        price: 100,
        color: '#ff00aa',
        id: 'position',
        draggable: 'out',
        tag: true,
        title: '多 1',
        body: '+5',
        closable: true,
        tagAlign: 'right',
        ...extra,
      })
    const span = (line: ReturnType<typeof priceLine>, id: string) => {
      const view = frame([line.primitive])
      drawMain(recorder().ctx, view)
      const y = view.price.yOf(100)
      return Array.from({ length: 400 }, (_, x) => x).filter((x) => line.primitive.hitTest!(x, y)?.id === id)
    }
    const plain = span(make({}), 'position:close')
    const moved = span(make({ tagOffset: 80 }), 'position:close')
    expect(plain.at(-1)! - moved.at(-1)!).toBe(80)
    const clickable = make({ tagClickable: true, tagBackground: '#123456' })
    const tag = span(clickable, 'position:tag')
    expect(tag.length).toBeGreaterThan(20)
    const view = frame([clickable.primitive])
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(clickable.primitive.hitTest!(tag[0], view.price.yOf(100))).toMatchObject({ cursor: 'ns-resize' })
    expect(clickable.primitive.hitTest!(tag[0], view.price.yOf(100))?.drag).toBeDefined()
    expect(calls.some((call) => call.op === 'fill' && call.fill === '#123456')).toBe(true)
  })

  it('tagShift 只挪标签条（药丸）：线仍画在准确的价上，标签的命中与 tagRect 跟着挪', () => {
    const make = (tagShift: number) =>
      priceLine({
        price: 100,
        color: '#ff00aa',
        id: 'leg',
        tag: true,
        title: '止盈',
        body: '+5',
        tagAlign: 'right',
        tagClickable: true,
        tagShift,
      })
    const at = (tagShift: number) => {
      const line = make(tagShift)
      const view = frame([line.primitive])
      const { ctx, calls } = recorder()
      drawMain(ctx, view)
      const y = view.price.yOf(100)
      const rowY = calls.find((call) => call.op === 'moveTo' && call.args[0] === 0)!.args[1] as number
      const scope = { y: (price: number) => view.price.yOf(price), width: 400, height: 300, dpr: 1 } as never
      return { line, y, rowY, rect: line.tagRect({ ...(scope as object), ctx, options: view.options } as never) }
    }
    const flat = at(0)
    const moved = at(24)
    expect(Math.abs(moved.rowY - flat.rowY)).toBeLessThanOrEqual(1)
    // 标签条挪下去 24px：线上原来标签的位置只剩线本身，标签（命中 id 带 :tag）在挪后的位置
    const tagX = 340
    expect(flat.line.primitive.hitTest!(tagX, flat.y)?.id).toBe('leg:tag')
    expect(moved.line.primitive.hitTest!(tagX, moved.y)?.id).toBe('leg')
    expect(moved.line.primitive.hitTest!(tagX, moved.y + 24)?.id).toBe('leg:tag')
    if (flat.rect && moved.rect) expect(moved.rect.top - flat.rect.top).toBe(24)
  })

  it.each([
    { precision: 0, step: 0.25, raw: 104.27, expected: 104.25 },
    { precision: 15, step: 0.1, raw: 104.3, expected: 104.3 },
    { precision: 2, step: 0.01, raw: 1.005, expected: 1.01 },
    { precision: 2, step: 2.5e-7, raw: 1.26e-6, expected: 1.25e-6 },
    { precision: 2, step: 5, raw: 102.5, expected: 105 },
    { precision: 1, step: 0, raw: 104.27, expected: 104.3 },
  ])('拖线按最小价位 $step 吸附，没给步长才按价轴精度 $precision 舍入', ({ precision, step, raw, expected }) => {
    const line = priceLine({ price: 100, color: '#ff00aa', id: 'order', draggable: true, step })
    const view = frame([line.primitive])
    view.price.priceAt = () => raw
    drawMain(recorder().ctx, { ...view, precision })
    const events: number[] = []
    line.subscribeDrag((event) => {
      if (event.phase !== 'start') events.push(event.price)
    })
    const y = view.price.yOf(100)
    const drag = line.primitive.hitTest!(50, y)!.drag!
    drag.move(50, y)
    drag.end()
    expect(events).toEqual([expected, expected])
    expect(line.options().price).toBe(expected)
  })

  it('把手：draggable 的小块能按住往外拖，线不动，事件带 handle；拖到的价吸附到 step 的整数倍；取消报原价', () => {
    const line = priceLine({
      price: 100,
      color: '#ff00aa',
      id: 'position',
      tag: true,
      title: '多 1',
      tagAlign: 'right',
      step: 0.5,
      chips: [
        { key: 'tp', text: 'TP', color: '#00ffaa', dashed: true, draggable: true },
        { key: 'sl', text: 'SL', color: '#ff0000', dashed: true },
      ],
    })
    const events: { phase: string; price: number; handle?: string }[] = []
    line.subscribeDrag((event) => events.push(event))
    const view = frame([line.primitive])
    drawMain(recorder().ctx, view)
    const y = view.price.yOf(100)
    const xs = Array.from({ length: 400 }, (_, x) => x)
    const tpX = xs.find((x) => line.primitive.hitTest!(x, y)?.id === 'position:tp')!
    const hit = line.primitive.hitTest!(tpX, y)!
    expect(hit.cursor).toBe('ns-resize')
    // 不是把手的块（SL 没开 draggable、也不 interactive）照旧挡着、不能拖
    expect(xs.some((x) => line.primitive.hitTest!(x, y)?.id === 'position:sl')).toBe(false)
    // 104.3 吸附到 104.5（step 0.5），104.6 也是 104.5：同一格不重复报
    hit.drag!.move(tpX, view.price.yOf(104.3))
    hit.drag!.move(tpX, view.price.yOf(104.6))
    hit.drag!.move(tpX, view.price.yOf(106.1))
    expect(line.options().price).toBe(100)
    hit.drag!.end()
    expect(events).toEqual([
      { phase: 'start', price: 100, handle: 'tp' },
      { phase: 'move', price: 104.5, handle: 'tp' },
      { phase: 'move', price: 106, handle: 'tp' },
      { phase: 'end', price: 106, handle: 'tp' },
    ])
    const again = line.primitive.hitTest!(tpX, y)!
    again.drag!.move(tpX, view.price.yOf(90))
    again.drag!.cancel()
    expect(events.at(-1)).toEqual({ phase: 'cancel', price: 100, handle: 'tp' })
  })

  it('glideTo：线沿弹簧滑到新价，不一下跳过去、不过冲，滑完停止重画；applyOptions 改价是直接到位', () => {
    const line = priceLine({ price: 100, color: '#ff00aa', id: 'o' })
    let updates = 0
    line.primitive.attached?.({ requestUpdate: () => void (updates += 1) })
    const view = frame([line.primitive])
    const yAt = (now: number) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, { ...view, now })
      return calls.find((call) => call.op === 'moveTo' && call.args[0] === 0)!.args[1] as number
    }
    const from = yAt(0)
    line.glideTo(104)
    const to = view.price.yOf(104)
    // 按 60 帧一帧一帧画 400ms
    const path = Array.from({ length: 25 }, (_, i) => yAt((i + 1) * 16))
    // 第一帧离开起点、还没到
    expect(path[0]).not.toBe(from)
    expect(Math.abs(path[0] - to)).toBeGreaterThan(Math.abs(from - to) * 0.5)
    // 一路往目标走、不过冲（价往上，y 往下减）
    for (let i = 1; i < path.length; i += 1) expect(path[i]).toBeLessThanOrEqual(path[i - 1] + 0.01)
    expect(Math.min(...path)).toBeGreaterThanOrEqual(to - 0.5)
    expect(Math.abs(path.at(-1)! - to)).toBeLessThanOrEqual(1)
    const settled = updates
    yAt(500)
    expect(updates).toBe(settled)
    line.applyOptions({ price: 96 })
    expect(Math.abs(yAt(520) - view.price.yOf(96))).toBeLessThanOrEqual(1)
  })

  it('opacity：整条线连标签条按它调淡，画完把画布的不透明度放回去', () => {
    const line = priceLine({ price: 100, color: '#ff00aa', tag: true, title: '止盈', opacity: 0.5 })
    const { ctx, calls } = recorder()
    const state = ctx as unknown as { globalAlpha: number }
    state.globalAlpha = 1
    const seen: number[] = []
    const raw = calls.push.bind(calls)
    calls.push = (...items: Call[]) => {
      for (const item of items) if (item.op === 'stroke' && item.stroke === '#ff00aa') seen.push(state.globalAlpha)
      return raw(...items)
    }
    drawMain(ctx, frame([line.primitive]))
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((alpha) => alpha === 0.5)).toBe(true)
    expect(state.globalAlpha).toBe(1)
  })
})

describe('标签让位细连线与挤在一起时的提醒线点击/拖动可达性', () => {
  it('图内药丸因让位偏离真实价位时，画一条细折线与锚点连回原价格线', () => {
    const shifted = priceLine({
      price: 100,
      color: '#26a69a',
      id: 'order-1',
      tag: true,
      tagStyle: 'pill',
      title: '买 限价',
      body: '0.1',
      tagShift: -26,
      draggable: true,
    })
    const { ctx, calls } = recorder()
    const view = frame([shifted.primitive])
    drawMain(ctx, view)
    const trueY = view.price.yOf(100)
    // 锚点圆心落在真实价位 y 上
    expect(calls.some((call) => call.op === 'arc' && Math.abs(Number(call.args[1]) - (trueY + 0.5)) < 1.5)).toBe(true)
  })

  it('提醒线与挂单挤在同一价位时，让位后的「提醒 ↑」标题块可直接命中并拖动，不被挂单横线抢走', () => {
    const alert = priceLine({
      price: 100,
      color: '#ffc03a',
      id: 'alert:1',
      title: '提醒 ↑',
      draggable: true,
    })
    const order = priceLine({
      price: 100,
      color: '#26a69a',
      id: 'order:1',
      tag: true,
      tagStyle: 'pill',
      title: '买 限价',
      body: '0.2',
      tagShift: -24,
      draggable: true,
    })
    const primitives = [alert.primitive, order.primitive]
    const view = frame(primitives)
    drawMain(recorder().ctx, view)
    // 在右价格轴左侧标题段区域扫描，应能直接命中并拖动被挤开的提醒线（即使另一条线的横线在同高度穿过）
    let foundAlertHit = false
    for (let y = 0; y < view.layout.paneHeight; y += 2) {
      const hit = hitPrimitives(primitives, 'main', view.layout.paneWidth - 12, y)
      if (hit?.id === 'alert:1' && hit.drag) {
        foundAlertHit = true
        break
      }
    }
    expect(foundAlertHit).toBe(true)
  })
})

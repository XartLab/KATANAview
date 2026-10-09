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
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { bidAskPrimitive } from './bid-ask'
import { PriceScale } from '../model/price-scale'
import type { Frame } from '../render/frame'
import { drawMain } from '../render/main-layer'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial } from '../model/types'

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

/** 现价线、现价标签、极值都关掉：画面上剩下的横线与标签就是买一卖一的。 */
function frame(primitives: Frame['primitives'], patch: DeepPartial<ChartOptions> = {}): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    maxima: 'off',
    lastPrice: { ...DEFAULT_OPTIONS.lastPrice, line: false, label: 'off' },
    bidAsk: 'both',
    ...patch,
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
/** 横线画在哪个 y：这种颜色的描边前最近一次 moveTo。 */
function rowOf(calls: Call[], color: string) {
  const index = calls.findIndex((call) => call.op === 'stroke' && call.stroke === color)
  const move = calls
    .slice(0, index)
    .reverse()
    .find((call) => call.op === 'moveTo')
  return move?.args[1] as number
}
const texts = (calls: Call[]) => calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])

const { bid, ask } = DEFAULT_OPTIONS.colors

describe('买一卖一（照 TradingView 的 Bid and Ask lines / labels）', () => {
  it('有报价：两条线画在买一、卖一的价上，价格轴上带名字的标签，颜色是买方、卖方色', () => {
    const quote = bidAskPrimitive()
    quote.setBidAsk({ bid: 99.5, ask: 100.5 })
    const view = frame([quote.primitive])
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(strokes(calls, bid)).toHaveLength(1)
    expect(strokes(calls, ask)).toHaveLength(1)
    expect(Math.abs(rowOf(calls, bid) - view.price.yOf(99.5))).toBeLessThanOrEqual(1)
    expect(Math.abs(rowOf(calls, ask) - view.price.yOf(100.5))).toBeLessThanOrEqual(1)
    expect(texts(calls)).toEqual(expect.arrayContaining(['Bid', 'Ask', '99.50', '100.50']))
    const fills = calls.filter((call) => call.op === 'fill').map((call) => call.fill)
    expect(fills).toEqual(expect.arrayContaining([bid, ask]))
  })

  it('名字来自 localization.labels：给了就用它，返回 undefined 的回到英文默认', () => {
    const quote = bidAskPrimitive()
    quote.setBidAsk({ bid: 99.5, ask: 100.5 })
    const { ctx, calls } = recorder()
    drawMain(
      ctx,
      frame([quote.primitive], { localization: { labels: (id) => (id === 'line.bid' ? '买一' : undefined) } }),
    )
    expect(texts(calls)).toEqual(expect.arrayContaining(['买一', 'Ask']))
    expect(texts(calls)).not.toContain('Bid')
  })

  it('没有报价不画：没给、给 null、两侧都不是正数，都是没有线也没有标签，更不拿现价顶', () => {
    const quote = bidAskPrimitive()
    const idle = (view: Frame) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, view)
      return calls
    }
    // 现价线与标签是开着的：它们照画，但买一卖一不出现。
    const view = frame([quote.primitive], { lastPrice: { line: true, label: 'both' } })
    for (const empty of [
      undefined,
      null,
      { bid: null, ask: null },
      { bid: Number.NaN, ask: 0 },
      { bid: -1, ask: Infinity },
    ]) {
      if (empty !== undefined) quote.setBidAsk(empty)
      const calls = idle(view)
      expect(strokes(calls, bid), JSON.stringify(empty)).toHaveLength(0)
      expect(strokes(calls, ask), JSON.stringify(empty)).toHaveLength(0)
      expect(texts(calls)).not.toContain('Bid')
      expect(texts(calls)).not.toContain('Ask')
      expect(quote.bidAsk()).toBeNull()
    }
  })

  it('只有一侧有价就只画那一侧', () => {
    const quote = bidAskPrimitive()
    quote.setBidAsk({ bid: 99.5, ask: null })
    const { ctx, calls } = recorder()
    drawMain(ctx, frame([quote.primitive]))
    expect(strokes(calls, bid)).toHaveLength(1)
    expect(strokes(calls, ask)).toHaveLength(0)
    expect(texts(calls)).toContain('Bid')
    expect(texts(calls)).not.toContain('Ask')
    expect(quote.bidAsk()).toEqual({ bid: 99.5, ask: null })
  })

  it('线与标签各自能开关（off / label / line / both）', () => {
    const quote = bidAskPrimitive()
    quote.setBidAsk({ bid: 99.5, ask: 100.5 })
    const drawn = (bidAsk: 'off' | 'label' | 'line' | 'both') => {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame([quote.primitive], { bidAsk }))
      return { lines: strokes(calls, bid).length + strokes(calls, ask).length, labels: texts(calls).includes('Bid') }
    }
    expect(drawn('off')).toEqual({ lines: 0, labels: false })
    expect(drawn('label')).toEqual({ lines: 0, labels: true })
    expect(drawn('line')).toEqual({ lines: 2, labels: false })
    expect(drawn('both')).toEqual({ lines: 2, labels: true })
    // 默认不显示。
    expect(DEFAULT_OPTIONS.bidAsk).toBe('off')
  })

  it('颜色可设：改选项里的买方、卖方色，线与标签跟着变', () => {
    const quote = bidAskPrimitive()
    quote.setBidAsk({ bid: 99.5, ask: 100.5 })
    const { ctx, calls } = recorder()
    drawMain(ctx, frame([quote.primitive], { colors: { bid: '#00ffaa', ask: '#ff00aa' } }))
    expect(strokes(calls, '#00ffaa')).toHaveLength(1)
    expect(strokes(calls, '#ff00aa')).toHaveLength(1)
    expect(strokes(calls, bid)).toHaveLength(0)
    expect(strokes(calls, ask)).toHaveLength(0)
    const fills = calls.filter((call) => call.op === 'fill').map((call) => call.fill)
    expect(fills).toEqual(expect.arrayContaining(['#00ffaa', '#ff00aa']))
  })

  it('换价：线跟着新价走；价没变就不请求重画，变了才请求', () => {
    const quote = bidAskPrimitive()
    let updates = 0
    quote.primitive.attached!({ requestUpdate: () => (updates += 1) })
    quote.setBidAsk({ bid: 99.5, ask: 100.5 })
    quote.setBidAsk({ bid: 99.5, ask: 100.5 })
    expect(updates).toBe(1)
    quote.setBidAsk({ bid: 99.6, ask: 100.5 })
    expect(updates).toBe(2)
    const view = frame([quote.primitive])
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(Math.abs(rowOf(calls, bid) - view.price.yOf(99.6))).toBeLessThanOrEqual(1)
    quote.setBidAsk(null)
    expect(updates).toBe(3)
    quote.setBidAsk(null)
    expect(updates).toBe(3)
    // 摘掉以后改价不再请求重画。
    quote.primitive.detached!()
    quote.setBidAsk({ bid: 99, ask: 101 })
    expect(updates).toBe(3)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { fillMarkersPrimitive } from './fill-markers'
import { withAlpha } from '../render/canvas'
import type { ChartPrimitive } from './primitive'
import { PriceScale } from '../model/price-scale'
import type { Frame } from '../render/frame'
import { drawMain } from '../render/main-layer'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar } from '../model/types'

type Call = { op: string; args: unknown[]; fill?: unknown; stroke?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args, fill: target.fillStyle, stroke: target.strokeStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const bars: Bar[] = Array.from({ length: 6 }, (_, k) => ({
  time: k * 60_000,
  open: 100,
  high: 110,
  low: 95,
  close: 105,
  volume: 10,
}))

function frame(primitive: ChartPrimitive): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    // 时间轴按 UTC 写：默认的本机时区下，非 UTC 的机器在 0 点那根写出「08:00」这类时刻，混进标签条文字的断言（UTC 下是日期数字，被滤掉）。
    timeZone: 'utc',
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
    primitives: [primitive],
  }
}

const texts = (calls: Call[]) => calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
const triangles = (calls: Call[]) => calls.filter((call) => call.op === 'closePath').length

describe('成交箭头', () => {
  it('按可见 K 线分侧留白，只取同侧最大叠高，超出三层仍保留逐笔标记', () => {
    const markers = fillMarkersPrimitive()
    const buy = { id: 'a', time: 60_000, price: 100, side: 'buy', text: '0.5' } as const
    const margins = () => markers.primitive.autoscaleMargins!(bars, 1, 2)
    markers.set([
      { ...buy, time: 0 },
      { ...buy, time: 180_000 },
    ])
    expect(margins()).toBeNull()
    markers.set([buy, { ...buy, time: 119_999 }, { ...buy, time: 120_000 }, { ...buy, side: 'sell', text: '' }])
    // 有字每层 4 + 11 + 1 + 14 = 30，没字是 15，最外一层距边缘另留 4。
    expect(margins()).toEqual({ above: 19, below: 64 })
    markers.set(Array.from({ length: 4 }, (_, i) => ({ ...buy, id: String(i) })))
    expect(margins()).toEqual({ above: 0, below: 94 })
    const { calls, ctx } = recorder()
    drawMain(ctx, frame(markers.primitive))
    expect(triangles(calls)).toBe(4)
    markers.set([])
    expect(margins()).toBeNull()
  })

  it.each([1, 2])('在高低点各叠两笔，四个数量都画在窗内并各自可点（像素比 %i）', (dpr) => {
    const markers = fillMarkersPrimitive()
    const fills = (['buy', 'buy', 'sell', 'sell'] as const).map((side, i) => ({
      id: String(i),
      text: `成交${i}`,
      price: 100,
      time: 60_000 + i,
      side,
    }))
    markers.set(fills)
    const view = frame(markers.primitive)
    view.layout.dpr = dpr
    const margins = markers.primitive.autoscaleMargins!(bars, 0, bars.length - 1)
    view.price.autoFit(95, 110, 100, 'snap', false, margins ?? undefined)
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    for (const fill of fills) {
      const label = calls.find((c) => c.op === 'fillText' && c.args[0] === fill.text)!
      const x = (label.args[1] as number) / dpr
      const y = (label.args[2] as number) / dpr
      // 文字的 14px 行盒居中，绘制基线比盒心低半个像素。
      expect(y - 0.5).toBeGreaterThan(7)
      expect(y - 0.5).toBeLessThan(view.layout.paneHeight - 7)
      expect(markers.primitive.hitTest!(x, y)?.id).toBe(`fill:${fill.id}`)
    }
  })

  it('每笔成交一个箭头，旁边写文字；买用成交买色、卖用成交卖色（与涨跌色脱钩）', () => {
    const markers = fillMarkersPrimitive()
    markers.set([
      { id: 'a', time: 60_000 + 5_000, price: 100, side: 'buy', text: '0.5 @ 100.00' },
      { id: 'b', time: 3 * 60_000, price: 108, side: 'sell', text: '0.5 @ 108.00' },
    ])
    const { ctx, calls } = recorder()
    const view = frame(markers.primitive)
    drawMain(ctx, view)
    expect(texts(calls)).toEqual(expect.arrayContaining(['0.5 @ 100.00', '0.5 @ 108.00']))
    const fills = calls.filter((call) => call.op === 'fill').map((call) => call.fill)
    expect(fills).toEqual(expect.arrayContaining([view.options.colors.fillBuy, view.options.colors.fillSell]))
    expect(triangles(calls)).toBe(2)
  })

  it('时间落在哪根 K 线里就画在哪根：成交时间在两根之间，画在前一根（x 一样）', () => {
    const a = fillMarkersPrimitive()
    a.set([{ id: 'x', time: 2 * 60_000, price: 100, side: 'buy', text: '' }])
    const b = fillMarkersPrimitive()
    b.set([{ id: 'x', time: 2 * 60_000 + 59_000, price: 100, side: 'buy', text: '' }])
    const first = recorder()
    drawMain(first.ctx, frame(a.primitive))
    const second = recorder()
    drawMain(second.ctx, frame(b.primitive))
    const tip = (calls: Call[]) =>
      calls.find((call) => call.op === 'moveTo' && call.args[1] !== undefined && triangles(calls) > 0)
    expect(tip(first.calls)!.args).toEqual(tip(second.calls)!.args)
  })

  it('比第一根还早的、价格不成立的不画；同一根同一侧的几笔，文字往外叠不盖在一起', () => {
    const markers = fillMarkersPrimitive()
    markers.set([
      { id: 'early', time: -1, price: 100, side: 'buy', text: '早' },
      { id: 'bad', time: 0, price: 0, side: 'buy', text: '坏' },
      { id: 'one', time: 60_000, price: 100, side: 'buy', text: '一' },
      { id: 'two', time: 60_000 + 1, price: 100, side: 'buy', text: '二' },
    ])
    const { ctx, calls } = recorder()
    drawMain(ctx, frame(markers.primitive))
    const own = ['早', '坏', '一', '二']
    expect(texts(calls).filter((text) => own.includes(text as string))).toEqual(['一', '二'])
    const ys = calls
      .filter((call) => call.op === 'fillText' && own.includes(call.args[0] as string))
      .map((call) => call.args[2] as number)
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(14)
  })

  it('文字不出窗格：成交在最右一根、文字比剩下的宽度长时，往左挪，两头都留在窗格里', () => {
    const markers = fillMarkersPrimitive()
    const text = 'W'.repeat(40)
    markers.set([{ id: 'edge', time: 5 * 60_000, price: 100, side: 'buy', text }])
    const { ctx, calls } = recorder()
    drawMain(ctx, frame(markers.primitive))
    const written = calls.find((call) => call.op === 'fillText' && call.args[0] === text)!
    const x = written.args[1] as number
    expect(x + (text.length * 6) / 2).toBeLessThanOrEqual(400)
    expect(x - (text.length * 6) / 2).toBeGreaterThanOrEqual(0)
  })

  it('躲开价格线的标签条：买的文字挪到标签条下面，卖的挪到上面，不被盖住', () => {
    const buy = { id: 'b', time: 5 * 60_000, price: 100, side: 'buy' as const, text: '买文字' }
    const sell = { id: 's', time: 5 * 60_000, price: 108, side: 'sell' as const, text: '卖文字' }
    const yOf = (calls: Call[], text: string) =>
      calls.find((call) => call.op === 'fillText' && call.args[0] === text)!.args[2] as number
    const free = fillMarkersPrimitive()
    free.set([buy, sell])
    const plain = recorder()
    drawMain(plain.ctx, frame(free.primitive))
    const block = { left: 0, right: 400, top: yOf(plain.calls, '买文字') - 9, bottom: yOf(plain.calls, '买文字') + 9 }
    const dodged = fillMarkersPrimitive(() => [block])
    dodged.set([buy])
    const below = recorder()
    drawMain(below.ctx, frame(dodged.primitive))
    expect(yOf(below.calls, '买文字') - 7).toBeGreaterThanOrEqual(block.bottom)
    const upper = { left: 0, right: 400, top: yOf(plain.calls, '卖文字') - 9, bottom: yOf(plain.calls, '卖文字') + 9 }
    const dodgedSell = fillMarkersPrimitive(() => [upper])
    dodgedSell.set([sell])
    const above = recorder()
    drawMain(above.ctx, frame(dodgedSell.primitive))
    expect(yOf(above.calls, '卖文字') + 7).toBeLessThanOrEqual(upper.top)
  })

  it('同一根同一侧的几笔都碰到标签条：避让后仍然一笔一行往外叠，不重叠', () => {
    const fills = (side: 'buy' | 'sell', price: number) =>
      ['一', '二', '三'].map((text, k) => ({ id: side + k, time: 5 * 60_000 + k, price, side, text }))
    const ysOf = (calls: Call[]) =>
      calls
        .filter((call) => call.op === 'fillText' && ['一', '二', '三'].includes(call.args[0] as string))
        .map((call) => call.args[2] as number)
    for (const [side, price] of [
      ['buy', 100],
      ['sell', 108],
    ] as const) {
      const free = fillMarkersPrimitive()
      free.set(fills(side, price))
      const plain = recorder()
      drawMain(plain.ctx, frame(free.primitive))
      const [first] = ysOf(plain.calls)
      // 标签条盖住第一行（也盖住往外叠的第二行的一部分）
      const block = { left: 0, right: 400, top: first - 9, bottom: first + 9 }
      const dodged = fillMarkersPrimitive(() => [block])
      dodged.set(fills(side, price))
      const hit = recorder()
      drawMain(hit.ctx, frame(dodged.primitive))
      const ys = ysOf(hit.calls)
      expect(ys).toHaveLength(3)
      const sorted = [...ys].sort((a, b) => a - b)
      for (let k = 1; k < sorted.length; k++) expect(sorted[k] - sorted[k - 1]).toBeGreaterThanOrEqual(14 - 1e-9)
    }
  })

  // 手算（frame()：窗格高 300，价格 90–110 自动适配，每根 K 线 low 95 / high 110）：箭头画在影线之外，不压在 K 线上
  it('买入箭头在这根 K 线最低价下方、卖出箭头在最高价上方，不压在 K 线上；文字在箭头外侧', () => {
    const markers = fillMarkersPrimitive()
    // 成交价（100、108）都在 K 线中间：旧写法会把箭头画在这两个价上，压进 K 线里
    markers.set([
      { id: 'b', time: 60_000, price: 100, side: 'buy', text: '开多 1' },
      { id: 's', time: 3 * 60_000, price: 108, side: 'sell', text: '平多 1' },
    ])
    const { ctx, calls } = recorder()
    const view = frame(markers.primitive)
    drawMain(ctx, view)
    const low = view.price.yOf(95)
    const high = view.price.yOf(110)
    const moves = calls.filter((call) => call.op === 'moveTo').map((call) => call.args as [number, number])
    const tips = moves.slice(-2)
    // 买：尖在最低价下方（y 更大），整个箭头与文字都在 low 之下
    expect(tips[0][1]).toBeGreaterThan(low)
    // 卖：尖在最高价上方（y 更小）
    expect(tips[1][1]).toBeLessThan(high)
    const lines = calls.filter((call) => call.op === 'lineTo').map((call) => call.args as [number, number])
    expect(Math.min(...lines.slice(0, 2).map((p) => p[1]))).toBeGreaterThan(low)
    expect(Math.max(...lines.slice(2, 4).map((p) => p[1]))).toBeLessThan(high)
    const textY = (text: string) =>
      calls.find((call) => call.op === 'fillText' && call.args[0] === text)!.args[2] as number
    expect(textY('开多 1')).toBeGreaterThan(Math.max(...lines.slice(0, 2).map((p) => p[1])))
    expect(textY('平多 1')).toBeLessThan(Math.min(...lines.slice(2, 4).map((p) => p[1])))
  })

  it('同柱的两个买单共用箭头，命中保留两个编号，卖单独立，重画后不带旧单', () => {
    const markers = fillMarkersPrimitive()
    const a = { id: 'a', time: 60_000, price: 100, side: 'buy' as const, text: '', compact: String }
    markers.set([a, { ...a, id: 'b', time: 60_001 }, { ...a, id: 'c', side: 'sell' }])
    const { ctx, calls } = recorder()
    const view = frame(markers.primitive)
    expect(markers.ids('a')).toEqual([])
    drawMain(ctx, view)
    expect(triangles(calls)).toBe(2)
    expect(markers.ids('a')).toEqual(['a', 'b'])
    expect(markers.ids('c')).toEqual(['c'])
    markers.set([a])
    drawMain(ctx, view)
    expect(markers.ids('a')).toEqual(['a'])
    expect(markers.ids('c')).toEqual([])
  })

  it('同一根同一侧的几笔，箭头一层一层往外叠，不画在同一处', () => {
    const markers = fillMarkersPrimitive()
    markers.set([
      { id: 'a', time: 60_000, price: 100, side: 'buy', text: '' },
      { id: 'b', time: 60_000 + 1, price: 100, side: 'buy', text: '' },
    ])
    const { ctx, calls } = recorder()
    drawMain(ctx, frame(markers.primitive))
    const tips = calls.filter((call) => call.op === 'moveTo').map((call) => call.args[1] as number)
    expect(tips).toHaveLength(2)
    expect(tips[1] - tips[0]).toBeGreaterThanOrEqual(11)
  })

  it('连线：进场到出场一条虚线，端点在进场价、出场价上；赚用涨色、亏用跌色；空数组摘掉', () => {
    const markers = fillMarkersPrimitive()
    markers.setLinks([
      { id: 'win', fromTime: 60_000, fromPrice: 100, toTime: 3 * 60_000, toPrice: 108, profit: true },
      { id: 'loss', fromTime: 60_000, fromPrice: 100, toTime: 4 * 60_000, toPrice: 92, profit: false },
    ])
    const { ctx, calls } = recorder()
    const view = frame(markers.primitive)
    drawMain(ctx, view)
    const pairs = calls
      .map((call, k) => ({ call, k }))
      .filter(({ call }) => call.op === 'lineTo' || call.op === 'moveTo')
      .map(({ call }) => call.args as [number, number])
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
    expect(near(pairs[0][1], view.price.yOf(100))).toBe(true)
    expect(near(pairs[1][1], view.price.yOf(108))).toBe(true)
    expect(near(pairs[3][1], view.price.yOf(92))).toBe(true)
    expect(pairs[1][0]).toBeGreaterThan(pairs[0][0])
    expect(calls.some((call) => call.op === 'setLineDash')).toBe(true)
    expect(calls.filter((call) => call.op === 'stroke').map((call) => call.stroke)).toEqual([
      view.options.colors.up,
      view.options.colors.down,
    ])
    markers.setLinks([])
    const empty = recorder()
    drawMain(empty.ctx, frame(markers.primitive))
    expect(empty.calls.some((call) => call.op === 'stroke')).toBe(false)
  })

  describe('聚焦的一笔', () => {
    const focus = { title: '平空 1.000', body: '+166.30 USDT（+0.17%）', exit: 'buy' as const }
    const win = { id: 'win', fromTime: 60_000, fromPrice: 100, toTime: 3 * 60_000, toPrice: 108, profit: true }
    const tints = [withAlpha(DEFAULT_OPTIONS.colors.up, 0.14), withAlpha(DEFAULT_OPTIONS.colors.down, 0.14)]
    const rects = (calls: Call[]) => calls.filter((call) => call.op === 'fillRect' && tints.includes(String(call.fill)))
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
    /** 去掉坐标轴上的刻度字，只剩标签条的字。 */
    // 时刻刻度随时区变（东八区下会多出「08:00」），
    // 漏掉「:」测试就只在 UTC 机器上过（2026-10-26 在非 UTC 的 runner 上挂过）。
    const labels = (calls: Call[]) => texts(calls).filter((text) => !/^[\d.:]+$/.test(String(text)))

    it('进出场之间一个淡色矩形：横向进场到出场所在的柱（两头各多半根柱宽），纵向进场价到出场价，赚淡涨色', () => {
      const markers = fillMarkersPrimitive()
      markers.setLinks([{ ...win, focus }])
      const { ctx, calls } = recorder()
      const view = frame(markers.primitive)
      drawMain(ctx, view)
      const box = rects(calls).find((call) => call.fill === withAlpha(view.options.colors.up, 0.14))
      expect(box).toBeDefined()
      const [x, y, width, height] = box!.args as [number, number, number, number]
      const half = view.time.barSpacing / 2
      // 柱的中线取整到像素列（±1 像素）
      expect(Math.abs(x - (view.time.xOf(1) - half))).toBeLessThanOrEqual(1)
      expect(Math.abs(x + width - (view.time.xOf(3) + half))).toBeLessThanOrEqual(1)
      expect(near(y, view.price.yOf(108))).toBe(true)
      expect(near(y + height, view.price.yOf(100))).toBe(true)
    })

    it('亏了淡跌色；标签条写作用数量与盈亏，字色随赚亏', () => {
      const markers = fillMarkersPrimitive()
      markers.setLinks([
        { ...win, toTime: 4 * 60_000, toPrice: 92, profit: false, focus: { ...focus, body: '−90.00 USDT（−0.90%）' } },
      ])
      const { ctx, calls } = recorder()
      const view = frame(markers.primitive)
      drawMain(ctx, view)
      expect(rects(calls).map((call) => call.fill)).toEqual([withAlpha(view.options.colors.down, 0.14)])
      expect(labels(calls)).toEqual(['平空 1.000', '−90.00 USDT（−0.90%）'])
      const body = calls.find((call) => call.op === 'fillText' && String(call.args[0]).startsWith('−90'))
      expect(body?.fill).toBe(view.options.colors.down)
    })

    it('没聚焦：只有虚线，没有矩形、没有标签条文字', () => {
      const markers = fillMarkersPrimitive()
      markers.setLinks([win])
      const { ctx, calls } = recorder()
      drawMain(ctx, frame(markers.primitive))
      expect(rects(calls)).toHaveLength(0)
      expect(labels(calls)).toEqual([])
      expect(calls.some((call) => call.op === 'setLineDash')).toBe(true)
    })

    it('聚焦的标签条放在出场点外侧，不压在盈亏框里；框保留虚线', () => {
      const markers = fillMarkersPrimitive()
      markers.setLinks([{ ...win, focus }])
      const { ctx, calls } = recorder()
      const view = frame(markers.primitive)
      drawMain(ctx, view)
      const title = calls.find((call) => call.op === 'fillText' && call.args[0] === '平空 1.000')!
      // 赚了，出场价在上：标签条的文字在出场价的上方（y 更小）
      expect(title.args[2] as number).toBeLessThan(view.price.yOf(108))
      expect(calls.some((call) => call.op === 'setLineDash' && (call.args[0] as number[]).length > 0)).toBe(true)
    })

    it('出场是卖（平多）时标签条在出场价下方，躲开上方的箭头文字', () => {
      const markers = fillMarkersPrimitive()
      markers.setLinks([{ ...win, toPrice: 92, profit: false, focus: { ...focus, exit: 'sell' } }])
      const { ctx, calls } = recorder()
      const view = frame(markers.primitive)
      drawMain(ctx, view)
      const title = calls.find((call) => call.op === 'fillText' && call.args[0] === '平空 1.000')!
      expect(title.args[2] as number).toBeGreaterThan(view.price.yOf(92))
    })

    it('换聚焦（标签文字变）要重画', () => {
      const markers = fillMarkersPrimitive()
      let updates = 0
      markers.primitive.attached!({ requestUpdate: () => updates++ })
      markers.setLinks([{ ...win, focus }])
      markers.setLinks([{ ...win, focus: { ...focus } }])
      expect(updates).toBe(1)
      markers.setLinks([{ ...win, focus: { ...focus, body: 'x' } }])
      expect(updates).toBe(2)
      markers.setLinks([win])
      expect(updates).toBe(3)
    })
  })

  it('整份替换：空数组摘掉全部；内容没变不重画', () => {
    const markers = fillMarkersPrimitive()
    let updates = 0
    markers.primitive.attached!({ requestUpdate: () => updates++ })
    const one = { id: 'a', time: 0, price: 100, side: 'buy' as const, text: 'x' }
    markers.set([one])
    markers.set([{ ...one }])
    expect(updates).toBe(1)
    markers.set([])
    expect(updates).toBe(2)
    const { ctx, calls } = recorder()
    drawMain(ctx, frame(markers.primitive))
    expect(triangles(calls)).toBe(0)
  })

  it('命中测试：箭头与文字那一块点得中，id 是 fill: 加标记 id；空处、没画的点不中', () => {
    const markers = fillMarkersPrimitive()
    markers.set([{ id: 'hit-me', time: 60_000 + 5_000, price: 100, side: 'buy', text: '买 0.5' }])
    expect(markers.primitive.hitTest!(100, 100)).toBeNull() // 还没画过
    const { ctx, calls } = recorder()
    const view = frame(markers.primitive)
    drawMain(ctx, view)
    const tip = calls.find((call) => call.op === 'moveTo' && triangles(calls) > 0)!
    const x = tip.args[0] as number
    const y = tip.args[1] as number
    // 买入箭头在最低价下方：尖在上、身子往下，取尖下面几像素
    expect(markers.primitive.hitTest!(x, y + 5)).toEqual({ id: 'fill:hit-me', cursor: 'pointer' })
    expect(markers.primitive.hitTest!(x + 50, y + 5)).toBeNull()
    expect(markers.primitive.hitTest!(x, y - 30)).toBeNull()
  })
})

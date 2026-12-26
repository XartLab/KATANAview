// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, RecordedBars } from './datafeed.ts'

// 从存着的逐笔建好的足迹柱在线上的紧凑编码（tradeBars.get，#1786）。纯函数，不碰 Node 与 DOM（依赖规则 market-wire-pure）。

/**
 * 一根柱在线上的样子：价格写成第几个最小价位的整数，价位明细按列，价位写成跟上一行的差，量写成乘过 10^digits 的整数。
 * BTC 永续一天的 5 分钟足迹有几十万行价位，一行一个对象会有几十兆。
 */
export type WireBar = {
  t: number
  /** 开、高、低、收，价位序号。 */
  p: [number, number, number, number]
  /** 最高、最低 Delta（整数量）。 */
  d: [number, number]
  /** 最后一笔的时刻，减去 t。 */
  l: number
  tick: number[]
  n: number[]
  b: number[]
  s: number[]
  /** 主动单的大小（跟上一行的差，整数量），这个大小的买单、卖单各几笔。旧版服务没有这几列：还原出来的柱就不带，不补零。 */
  z?: number[]
  zb?: number[]
  zs?: number[]
  /** 最大的几笔单：时刻减去 t、均价（离最低价几个最小价位）、大小、几笔成交（主动卖写成负的）。 */
  ot?: number[]
  op?: number[]
  oz?: number[]
  of?: number[]
}
export type RecordedBarsHead = Omit<RecordedBars, 'bars'> & { digits: number }

function decimalsOf(step: number): number {
  for (let places = 0; places < 12; places++)
    if (Math.abs(Math.round(step * 10 ** places) - step * 10 ** places) < 1e-9) return places
  return 12
}

/** 量最多九位小数（DBN 的定点就是 1e-9）：找够用的最少位数。 */
function digitsOf(bars: readonly Bar[]): number {
  let digits = 0
  const need = (value: number) => {
    while (digits < 9 && Math.abs(Math.round(value * 10 ** digits) / 10 ** digits - value) > 1e-10) digits++
  }
  for (const bar of bars) {
    const rows = bar.priceVolumes!
    for (let at = 0; at < rows.length; at += 5) {
      need(rows[at + 3])
      need(rows[at + 4])
    }
    // 几张单加起来凑整的，单张可能更碎：大小要另看。
    const sizes = bar.orderSizes ?? []
    for (let at = 0; at < sizes.length; at += 3) need(sizes[at])
  }
  return digits
}

export function encodeRecordedBars(
  recorded: RecordedBars,
  tickSize: number,
): { head: RecordedBarsHead; bars: WireBar[] } {
  const { bars, ...rest } = recorded
  const digits = digitsOf(bars)
  const unit = 10 ** digits
  const tickOf = (price: number) => Math.round(price / tickSize)
  const whole = (value: number) => Math.round(value * unit)
  const encodeOrders = (bar: Bar, sizes: Float64Array, big: Float64Array) => {
    const z: number[] = []
    const zb: number[] = []
    const zs: number[] = []
    let previous = 0
    for (let at = 0; at < sizes.length; at += 3) {
      const size = whole(sizes[at])
      z.push(size - previous)
      previous = size
      zb.push(sizes[at + 1])
      zs.push(sizes[at + 2])
    }
    const ot: number[] = []
    const op: number[] = []
    const oz: number[] = []
    const of: number[] = []
    const low = tickOf(bar.low)
    for (let at = 0; at < big.length; at += 5) {
      ot.push(big[at] - bar.time)
      op.push(tickOf(big[at + 1]) - low)
      oz.push(whole(big[at + 2]))
      of.push(big[at + 3] * big[at + 4])
    }
    return { z, zb, zs, ot, op, oz, of }
  }
  return {
    head: { ...rest, digits },
    bars: bars.map((bar) => {
      const rows = bar.priceVolumes!
      const wire: WireBar = {
        t: bar.time,
        p: [tickOf(bar.open), tickOf(bar.high), tickOf(bar.low), tickOf(bar.close)],
        d: [whole(bar.maxDelta!), whole(bar.minDelta!)],
        l: bar.lastTime! - bar.time,
        tick: [],
        n: [],
        b: [],
        s: [],
      }
      let previous = 0
      for (let at = 0; at < rows.length; at += 5) {
        const tick = tickOf(rows[at])
        wire.tick.push(tick - previous)
        previous = tick
        wire.n.push(rows[at + 2])
        wire.b.push(whole(rows[at + 3]))
        wire.s.push(whole(rows[at + 4]))
      }
      if (bar.orderSizes && bar.bigOrders) Object.assign(wire, encodeOrders(bar, bar.orderSizes, bar.bigOrders))
      return wire
    }),
  }
}

/** 还原成图表的柱；形状不对抛错。 */
export function decodeRecordedBars(head: RecordedBarsHead, bars: readonly WireBar[], tickSize: number): RecordedBars {
  const { digits, ...rest } = head
  const unit = 10 ** digits
  const places = decimalsOf(tickSize)
  const price = (tick: number) => Number((tick * tickSize).toFixed(places))
  /** 形状同图表包的 ORDER_SIZE、BIG_ORDER。 */
  const orders = ({ t, p, z, zb, zs, ot, op, oz, of }: WireBar): Pick<Bar, 'orderSizes' | 'bigOrders'> => {
    if (!z || !zb || !zs || !ot || !op || !oz || !of) return {}
    if ([zb, zs].some((each) => each.length !== z.length) || [op, oz, of].some((each) => each.length !== ot.length))
      throw new Error('recorded order columns differ in length')
    const orderSizes = new Float64Array(z.length * 3)
    let size = 0
    for (let i = 0; i < z.length; i++) {
      size += z[i]
      orderSizes.set([size / unit, zb[i], zs[i]], i * 3)
    }
    const bigOrders = new Float64Array(ot.length * 5)
    for (let i = 0; i < ot.length; i++)
      bigOrders.set([t + ot[i], price(p[2] + op[i]), oz[i] / unit, Math.sign(of[i]), Math.abs(of[i])], i * 5)
    return { orderSizes, bigOrders }
  }
  return {
    ...rest,
    bars: bars.map((bar): Bar => {
      const count = bar.tick.length
      if (bar.n.length !== count || bar.b.length !== count || bar.s.length !== count)
        throw new Error('recorded bar columns differ in length')
      const rows = new Float64Array(count * 5)
      let tick = 0
      let buy = 0
      let sell = 0
      for (let i = 0; i < count; i++) {
        tick += bar.tick[i]
        buy += bar.b[i]
        sell += bar.s[i]
        rows.set([price(tick), (bar.b[i] + bar.s[i]) / unit, bar.n[i], bar.b[i] / unit, bar.s[i] / unit], i * 5)
      }
      return {
        time: bar.t,
        open: price(bar.p[0]),
        high: price(bar.p[1]),
        low: price(bar.p[2]),
        close: price(bar.p[3]),
        volume: (buy + sell) / unit,
        buyVolume: buy / unit,
        priceVolumes: rows,
        ...orders(bar),
        maxDelta: bar.d[0] / unit,
        minDelta: bar.d[1] / unit,
        lastTime: bar.t + bar.l,
      }
    }),
  }
}

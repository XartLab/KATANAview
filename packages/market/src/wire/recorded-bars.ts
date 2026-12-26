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
        maxDelta: bar.d[0] / unit,
        minDelta: bar.d[1] / unit,
        lastTime: bar.t + bar.l,
      }
    }),
  }
}


// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, TradeEdge } from '@katanaview/market/wire/datafeed'
import { orderTally, type Order, type OrderTally } from '@katanaview/market/wire/order-tally'
import type { TradeColumnsRaw } from './trade-frames.ts'

// 从存着的逐笔直接汇总（#1786）：时间柱的足迹、一段时间按价位的成交。规则与图表包的 tradeBars（trade-bars.ts）逐条一样，
// trade-tally.test.ts 拿同一批成交两边各算一遍对数；这里另写一份是为了不给每笔造对象：BTC 永续一天四五百万笔（2026-12-19 到 25 日实测 303 万到 682 万）。
// 量用落盘的整数加，最后再除，没有浮点误差。单笔大小（并单、留最大的几笔）不另写，用的就是图表那一份 orderTally。

const DAY = 86_400_000

/** 一个价位：主动买量、主动卖量（落盘的整数）、笔数。 */
type Cell = { buy: number; sell: number; trades: number }

type Forming = {
  time: number
  last: number
  open: number
  high: number
  low: number
  close: number
  buy: number
  sell: number
  maxDelta: number
  minDelta: number
  cells: Map<number, Cell>
  orders: OrderTally
}

/** 最小价位的小数位数（同 tradeBars 的 decimalsOf）。 */
function decimalsOf(step: number): number {
  for (let places = 0; places < 12; places++)
    if (Math.abs(Math.round(step * 10 ** places) - step * 10 ** places) < 1e-9) return places
  return 12
}

export type TimeBarTally = {
  /** 加一批成交里第 start 行起的；时间不在 [from, to] 里的跳过。 */
  push(columns: TradeColumnsRaw, start: number): void
  bars(): Bar[]
  /** 最后一笔的时刻、那一毫秒的成交号、最后那张单：实时成交从它之后接着算。 */
  edge(): TradeEdge
}

/** 时间柱：桶从每个 UTC 日 0 点起算，每天开头断开（同 tradeBars 的 time 规则）。 */
export function tallyTimeBars(ms: number, tickSize: number, from: number, to: number): TimeBarTally {
  const places = decimalsOf(tickSize)
  const priceOf = (tick: number) => Number((tick * tickSize).toFixed(places))
  const out: Bar[] = []
  let bar: Forming | null = null
  let edge = from - 1
  let ids: string[] = []
  /** 收完的那根的最后一张单。 */
  let order: Order | null = null
  let unit = 1

  const close = () => {
    if (!bar) return
    const ticks = [...bar.cells.keys()].sort((a, b) => a - b)
    // 每行五个数：价位、成交量、笔数、主动买、主动卖（图表包 PRICE_VOLUME 的次序）。
    const rows = new Float64Array(ticks.length * 5)
    ticks.forEach((tick, i) => {
      const cell = bar!.cells.get(tick)!
      rows.set([priceOf(tick), (cell.buy + cell.sell) / unit, cell.trades, cell.buy / unit, cell.sell / unit], i * 5)
    })
    out.push({
      time: bar.time,
      open: priceOf(bar.open),
      high: priceOf(bar.high),
      low: priceOf(bar.low),
      close: priceOf(bar.close),
      volume: (bar.buy + bar.sell) / unit,
      buyVolume: bar.buy / unit,
      priceVolumes: rows,
      ...bar.orders.snapshot(),
      maxDelta: bar.maxDelta / unit,
      minDelta: bar.minDelta / unit,
      lastTime: bar.last,
    })
    order = bar.orders.last()
    bar = null
  }

  return {
    push(columns, start) {
      unit = 10 ** columns.decimals
      for (let i = start; i < columns.rows; i++) {
        const time = columns.time[i]
        // 比上一笔早的跳过：同 tradeBars（成交号的次序与时间的次序不一致时，两边取舍一样）。
        if (time < from || time > to || time < edge) continue
        if (time > edge) {
          edge = time
          ids = []
        }
        ids.push(String(columns.id[i]))
        const day = Math.floor(time / DAY) * DAY
        const bucket = day + Math.floor((time - day) / ms) * ms
        const tick = Math.round(columns.price[i] / 1e9 / tickSize)
        const size = columns.size[i]
        if (bar && bar.time !== bucket) close()
        bar ??= {
          time: bucket,
          last: time,
          open: tick,
          high: tick,
          low: tick,
          close: tick,
          buy: 0,
          sell: 0,
          maxDelta: -Infinity,
          minDelta: Infinity,
          cells: new Map(),
          orders: orderTally((price) => priceOf(Math.round(price / tickSize))),
        }
        if (tick > bar.high) bar.high = tick
        if (tick < bar.low) bar.low = tick
        bar.close = tick
        bar.last = time
        let cell = bar.cells.get(tick)
        if (!cell) bar.cells.set(tick, (cell = { buy: 0, sell: 0, trades: 0 }))
        cell.trades += 1
        if (columns.buy[i]) {
          cell.buy += size
          bar.buy += size
        } else {
          cell.sell += size
          bar.sell += size
        }
        bar.orders.add(time, columns.buy[i] ? 'buy' : 'sell', columns.price[i] / 1e9, size / unit)
        const delta = bar.buy - bar.sell
        if (delta > bar.maxDelta) bar.maxDelta = delta
        if (delta < bar.minDelta) bar.minDelta = delta
      }
    },
    bars() {
      close()
      return out
    },
    edge: () => ({ time: edge, ids, order: bar ? bar.orders.last() : order }),
  }
}

/** 按价位的成交：键是 1e-9 定点的价格，每个价位 [主动买, 主动卖, 笔数]（买卖是基础币数量）。 */
export type Profile = Map<number, [number, number, number]>

export function addToProfile(profile: Profile, columns: TradeColumnsRaw, start: number, from: number, to: number) {
  const unit = 10 ** columns.decimals
  for (let i = start; i < columns.rows; i++) {
    const time = columns.time[i]
    if (time < from || time > to) continue
    let cell = profile.get(columns.price[i])
    if (!cell) profile.set(columns.price[i], (cell = [0, 0, 0]))
    cell[columns.buy[i] ? 0 : 1] += columns.size[i] / unit
    cell[2] += 1
  }
}

export function mergeProfile(into: Profile, from: Profile) {
  for (const [price, [buy, sell, trades]] of from) {
    const cell = into.get(price)
    if (!cell) into.set(price, [buy, sell, trades])
    else {
      cell[0] += buy
      cell[1] += sell
      cell[2] += trades
    }
  }
}

/** 并成宽 group 的桶（价格是桶的下沿，同模拟源），价格升序。累加的浮点误差按 1e-9 收掉。 */
export function profileRows(profile: Profile, group: number) {
  const width = Math.max(1, Math.round(group * 1e9))
  const buckets: Profile = new Map()
  for (const [price, cell] of profile) mergeProfile(buckets, new Map([[Math.floor(price / width) * width, [...cell]]]))
  const clean = (value: number) => Math.round(value * 1e9) / 1e9
  return [...buckets]
    .sort((a, b) => a[0] - b[0])
    .map(([price, [buy, sell, trades]]) => ({
      price: price / 1e9,
      volume: clean(buy + sell),
      trades,
      buyVolume: clean(buy),
      sellVolume: clean(sell),
    }))
}

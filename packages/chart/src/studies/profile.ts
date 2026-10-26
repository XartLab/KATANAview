// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../model/types'

// 成交量分布（Volume Profile）的共用计算：一段柱的价位明细并成行、POC、价值区。足迹每根柱的价值区也用这里的价值区算法，
// 成交量分布、足迹、集群统计的数都从同一份价位明细来。

/** 并好的行，价格升序：price 是这一行最低的那个价位，四列分别是成交量、笔数、主动买量、主动卖量。 */
export type ProfileRows = {
  price: Float64Array
  volume: Float64Array
  trades: Float64Array
  buy: Float64Array
  sell: Float64Array
}

/**
 * bars[from..to]（含两头）的价位明细并成行：每 group 个最小价位一行，从 0 价位对齐（第 k 行是 [k·group·tick, (k+1)·group·tick)，
 * 跟足迹的行一样），价格升序；没有成交的行不给。没有价位明细的柱不算。
 */
export function profileRows(bars: readonly Bar[], from: number, to: number, tick: number, group: number): ProfileRows {
  const { stride, volume: V, trades: T, buyVolume: B, sellVolume: S } = PRICE_VOLUME
  const sums = new Map<number, Float64Array>()
  const flush = (key: number, volume: number, trades: number, buy: number, sell: number) => {
    let entry = sums.get(key)
    if (!entry) {
      entry = new Float64Array(4)
      sums.set(key, entry)
    }
    entry[0] += volume
    entry[1] += trades
    entry[2] += buy
    entry[3] += sell
  }
  const inverse = 1 / tick
  for (let index = Math.max(0, from); index <= Math.min(bars.length - 1, to); index++) {
    const levels = bars[index].priceVolumes
    if (!levels || levels.length === 0) continue
    // 价位明细按价格升序，同一行的价位挨着：一行里先加在局部变量上，换行时才并进 Map（可见范围一拖就重算，这里要快）。
    let last = Math.floor(Math.round(levels[0] * inverse) / group)
    let volume = 0
    let trades = 0
    let buy = 0
    let sell = 0
    for (let at = 0; at < levels.length; at += stride) {
      const key = Math.floor(Math.round(levels[at] * inverse) / group)
      if (key !== last) {
        flush(last, volume, trades, buy, sell)
        last = key
        volume = trades = buy = sell = 0
      }
      volume += levels[at + V]
      trades += levels[at + T]
      buy += levels[at + B]
      sell += levels[at + S]
    }
    flush(last, volume, trades, buy, sell)
  }
  const keys = [...sums.keys()].sort((a, b) => a - b)
  const count = keys.length
  const rows: ProfileRows = {
    price: new Float64Array(count),
    volume: new Float64Array(count),
    trades: new Float64Array(count),
    buy: new Float64Array(count),
    sell: new Float64Array(count),
  }
  const places = Math.max(0, -Math.floor(Math.log10(tick) - 1e-9)) + 2
  keys.forEach((key, index) => {
    const entry = sums.get(key)!
    rows.price[index] = Number((key * group * tick).toFixed(places))
    rows.volume[index] = entry[0]
    rows.trades[index] = entry[1]
    rows.buy[index] = entry[2]
    rows.sell[index] = entry[3]
  })
  return rows
}

/** POC：成交量最大的那一行（并列取价格最低的）；没有成交时 -1。 */
export function pocIndex(volume: ArrayLike<number>): number {
  let poc = -1
  for (let index = 0; index < volume.length; index++)
    if (volume[index] > 0 && (poc < 0 || volume[index] > volume[poc])) poc = index
  return poc
}

/**
 * 价值区（照 ATAS 开源的 DynamicLevels.cs 的 GetValueArea，2026-10-09 读）：从 POC 开始，每次比上面 step 行与下面 step 行的
 * 成交量合计，加大的那边（一样大加上面；一边到头了那边算 0），加到够 share（0.7 是 70%）为止；两边都到头时停。
 * 返回最低、最高那行的下标；没成交时是 null。poc 给了就从那一行起算（动态价位通道的 Delta 模式 POC 不是成交量最大的行）。
 */
export function valueArea(
  volume: ArrayLike<number>,
  share: number,
  step = 1,
  poc = pocIndex(volume),
): { low: number; high: number } | null {
  if (poc < 0 || poc >= volume.length) return null
  let total = 0
  for (let index = 0; index < volume.length; index++) total += volume[index]
  const target = total * share
  const last = volume.length - 1
  let low = poc
  let high = poc
  let sum = volume[poc]
  while (sum <= target && (low > 0 || high < last)) {
    let up = 0
    let upTo = high
    for (let k = 0; k < step && upTo < last; k++) up += volume[++upTo]
    let down = 0
    let downTo = low
    for (let k = 0; k < step && downTo > 0; k++) down += volume[--downTo]
    if (up === 0 && down === 0) {
      high = upTo
      low = downTo
      continue
    }
    if (up >= down) {
      high = upTo
      sum += up
    } else {
      low = downTo
      sum += down
    }
    if (sum >= target) break
  }
  return { low, high }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SPANS: Record<string, number> = {
  m1: MINUTE,
  m5: 5 * MINUTE,
  m15: 15 * MINUTE,
  m30: 30 * MINUTE,
  h1: HOUR,
  h2: 2 * HOUR,
  h4: 4 * HOUR,
  h6: 6 * HOUR,
}

/**
 * 这个时间属于哪个时段（编号，换了就是下一个分布或 TPO 轮廓）：m1…h6 按 UTC 整点切；day 按 UTC 日、week 从周一起、month 从 1 号起，
 * 都从 start 点（UTC）开始。
 */
export function periodKey(time: number, period: string, start: number): number {
  const span = SPANS[period]
  if (span) return Math.floor(time / span)
  const shifted = time - start * HOUR
  if (period === 'week') return Math.floor((shifted - 4 * DAY) / (7 * DAY))
  if (period === 'month') {
    const date = new Date(shifted)
    return date.getUTCFullYear() * 12 + date.getUTCMonth()
  }
  return Math.floor(shifted / DAY)
}

/** 这个时间所在时段的开始（毫秒），跟 periodKey 同一种切法。 */
export function periodStart(time: number, period: string, start: number): number {
  const span = SPANS[period]
  if (span) return Math.floor(time / span) * span
  const shifted = time - start * HOUR
  if (period === 'week') return Math.floor((shifted - 4 * DAY) / (7 * DAY)) * 7 * DAY + 4 * DAY + start * HOUR
  if (period === 'month') {
    const date = new Date(shifted)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) + start * HOUR
  }
  return Math.floor(shifted / DAY) * DAY + start * HOUR
}

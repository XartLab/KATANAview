// SPDX-License-Identifier: AGPL-3.0-only
import { type FlowBucket } from '../kit/paint/bar-flow'

// 成交量统计（OpenMarket Volume Stats，2026-10-08 读自其用户指南与截图）的读数：最近 24 小时、30 分钟一格的主动买、
// 主动卖成交额（kit/bar-flow.ts 算）。
// - 不指着图时：24 小时成交额，跟前一个 24 小时比的百分比；BUY / SELL 是这 24 小时的。
// - 指着某一格：那一格的成交额，跟前一格比的百分比；BUY / SELL 是那一格的。
//   （指南说悬停时百分比是「跟前一格比」；不悬停时比什么没写，这里取跟前一个 24 小时比，跟「24 小时」的读数对得上。）

/** 头部的读数。time 是指着的那一格（null：没指着，读数是整 24 小时）；change 是百分比，没得比是 null。 */
export type VolumeReadout = { time: number | null; total: number; change: number | null; buy: number; sell: number }

const sum = (buckets: readonly FlowBucket[]) => buckets.reduce((total, bucket) => total + bucket.buy + bucket.sell, 0)
const percent = (now: number, before: number) => (before > 0 ? (now / before - 1) * 100 : null)

/** buckets 是最近 24 小时，previous 是再往前 24 小时；hover 是指着第几格。 */
export function volumeReadout(
  buckets: readonly FlowBucket[],
  previous: readonly FlowBucket[],
  hover: number | null,
): VolumeReadout {
  if (hover === null || !buckets[hover]) {
    const total = sum(buckets)
    return {
      time: null,
      total,
      change: previous.length ? percent(total, sum(previous)) : null,
      buy: buckets.reduce((value, bucket) => value + bucket.buy, 0),
      sell: buckets.reduce((value, bucket) => value + bucket.sell, 0),
    }
  }
  const bucket = buckets[hover]
  const before = hover > 0 ? buckets[hover - 1] : previous[previous.length - 1]
  const total = bucket.buy + bucket.sell
  return {
    time: bucket.time,
    total,
    change: before ? percent(total, before.buy + before.sell) : null,
    buy: bucket.buy,
    sell: bucket.sell,
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// 强平分桶、窗口汇总与连环强平判定（#1778）。
//
// 出处：照 zadescoxp/order-flow-screener（Apache-2.0，提交 3b895b7）`lib/engine/derivatives.ts` 的
// `bucketLiquidations`、`summarizeLiquidations`、`isLiquidationCascade` 三个函数改写，2026-11-12 读。
// 改动：输入换成我们的 `Liquidation`（time 毫秒；side 是强平单方向：sell = 多头被强平，buy = 空头被强平），
// 名义额取 price × amount（上游的强平记录自带 quoteVolume，我们的没有）；阈值改成有默认值的参数。
//
// 数据局限：币安的强平推送是每个品种每 1000ms 最多一笔的快照（packages/service/src/exchanges/binance/liquidations.ts
// 的文件头注释，2026-10-25 读自币安文档），密集强平时看到的比实际少，所以这里的名义额与笔数是抽样值，不是全量。
import type { Liquidation } from '@katanaview/chart/datafeed'

export type LiquidationBucket = {
  /** 桶的起点（毫秒，含）；桶覆盖 [time, time + bucketMs)。 */
  time: number
  /** 多头被强平的名义额（价 × 量）。 */
  longNotional: number
  /** 空头被强平的名义额。 */
  shortNotional: number
  longQty: number
  shortQty: number
  /** 这个桶里的笔数。 */
  count: number
}

export type LiquidationSummary = {
  longNotional: number
  shortNotional: number
  count: number
  /** 名义额最大的一笔；窗口内没有强平时为 null。 */
  largest: Liquidation | null
}

const notionalOf = (l: Liquidation): number => l.price * l.amount

/** 强平单卖出（sell）是多头被强平。 */
const isLong = (l: Liquidation): boolean => l.side === 'sell'

/**
 * 把强平装进以 `now` 所在桶为终点的 `count` 个等宽桶，最旧的在前，空桶也保留。
 * 落在窗口外的记录丢掉。`count` 或 `bucketMs` 不是正数时返回空数组。
 */
export function bucketLiquidations(
  liquidations: readonly Liquidation[],
  bucketMs: number,
  count: number,
  now: number,
): LiquidationBucket[] {
  if (!(bucketMs > 0) || !(count > 0)) return []
  const end = Math.floor(now / bucketMs) * bucketMs
  const start = end - (count - 1) * bucketMs
  const buckets: LiquidationBucket[] = Array.from({ length: count }, (_, i) => ({
    time: start + i * bucketMs,
    longNotional: 0,
    shortNotional: 0,
    longQty: 0,
    shortQty: 0,
    count: 0,
  }))
  for (const l of liquidations) {
    const index = Math.floor((l.time - start) / bucketMs)
    if (index < 0 || index >= count) continue
    const bucket = buckets[index]
    if (isLong(l)) {
      bucket.longNotional += notionalOf(l)
      bucket.longQty += l.amount
    } else {
      bucket.shortNotional += notionalOf(l)
      bucket.shortQty += l.amount
    }
    bucket.count += 1
  }
  return buckets
}

/**
 * 到货顺序可以比交易所时间晚多少毫秒：从新往旧扫时，越过 `since` 之后再多看这么久才停。
 * 上游写 60_000，没写依据；待定（#1778）。
 */
export const ARRIVAL_SLACK_MS = 60_000

/**
 * 汇总 `since`（毫秒，含）之后的强平。输入按到货顺序（旧在前），不同来源之间到货可以比交易所时间晚几秒，
 * 所以从新往旧扫，越过 `since` 后再多看 `slackMs` 才停。
 */
export function summarizeLiquidations(
  liquidations: readonly Liquidation[],
  since: number,
  slackMs: number = ARRIVAL_SLACK_MS,
): LiquidationSummary {
  const summary: LiquidationSummary = { longNotional: 0, shortNotional: 0, count: 0, largest: null }
  let largestNotional = 0
  for (let i = liquidations.length - 1; i >= 0; i -= 1) {
    const l = liquidations[i]
    if (l.time < since - slackMs) break
    if (l.time < since) continue
    const notional = notionalOf(l)
    if (isLong(l)) summary.longNotional += notional
    else summary.shortNotional += notional
    summary.count += 1
    if (!summary.largest || notional > largestNotional) {
      summary.largest = l
      largestNotional = notional
    }
  }
  return summary
}

export type LiquidationCascadeOptions = {
  /** 最近一桶的名义额至少是前序非空桶中位数的几倍才算连环。上游默认 5，没写依据；待定（#1778）。 */
  multiple?: number
  /** 最近一桶名义额的绝对下限（须严格大于才算）。上游默认 0；待定（#1778）。 */
  floor?: number
  /** 至少要有几个桶才判（含最近一桶）。上游写死 4，没写依据；待定（#1778）。 */
  minBuckets?: number
  /** 前序非空桶至少几个才判。上游写死 3，没写依据；待定（#1778）。 */
  minHistory?: number
}

/**
 * 连环强平：最近一桶（数组最后一个）的多空合计名义额，高于前序非空桶中位数的 `multiple` 倍，且高于绝对下限。
 * 出处：上游 `isLiquidationCascade`（2026-11-12 读；基线用中位数，不是均值）。
 * 桶不够、或前序非空桶不够时返回 false（没有可比的基线，不下判断）。
 */
export function isLiquidationCascade(
  buckets: readonly LiquidationBucket[],
  options: LiquidationCascadeOptions = {},
): boolean {
  const { multiple = 5, floor = 0, minBuckets = 4, minHistory = 3 } = options
  if (buckets.length < minBuckets) return false
  const last = buckets[buckets.length - 1]
  const total = last.longNotional + last.shortNotional
  if (total <= floor) return false
  const history = buckets
    .slice(0, -1)
    .map((b) => b.longNotional + b.shortNotional)
    .filter((v) => v > 0)
    .sort((a, b) => a - b)
  if (history.length < minHistory) return false
  const median = history[Math.floor(history.length / 2)]
  return total >= median * multiple
}

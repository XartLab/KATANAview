// SPDX-License-Identifier: AGPL-3.0-only
//
// 赚钱效应与强弱对比（#2423，标准定义在 wire/cn/earnings.ts）。纯函数。
// 口径出处：通达信金融终端在线说明书 6-15「盘面分析」（https://www.tdx.com.cn/products/helpfile/tdxw/index.html，2026-11-27 读）。
// 说明书原文写了的：
// - 赚钱效应由三块组成：① 涨停对比（涨停、跌停、炸板的只数，涨停数的增幅，封板成功率）；② 昨日涨停股平均涨幅与分段图（今天落在各涨幅档的只数）；
//   ③ 市值分档涨幅（按总市值分 6 档，各档的涨幅）。不是一个 0 到 100 的分。
// - 强弱分析：技术面与资金面两个分，各 1–10 分、各占一半权重，大于 5 是走强；技术面用上涨家数占比，资金面用指数涨跌幅。
// 说明书没写、我们补的（都标待定）：
// - 涨停与昨日涨停「剔除还没开板的新股」：我们没有上市日期的来源，剔不掉；涨停数、昨日涨停数里仍含这样的新股。
// - 分段图的档界 PREV_EDGES（今天涨跌幅，%）与市值分档的档界 CAP_EDGES（总市值，亿元）：自拟，开着测量票 #2427。
// - 1–10 分怎么映射：线性。技术面 = 1 + 9 × 上涨家数占比（0% 是 1 分，100% 是 10 分）；资金面 = 1 + 9 × (指数涨跌幅 + 3%) ÷ 6%（−3% 是 1 分，+3% 是 10 分，超出取端点）；
//   总分取两个分的平均（各占一半）。±3% 取自 cnMarketMetrics 的强涨强跌线（cn-pools-derived.ts，TSP），不是说明书的，没有实测依据：待测量，测量票 #2427（和 PREV_EDGES、CAP_EDGES 同一张）。
// - 技术面说明书用「对应指数」的上涨家数占比，我们没有指数成分，用全市场（沪深京）的上涨家数占比；资金面用上证指数涨跌幅。
// - 涨停增幅 = 今天涨停数 ÷ 上一个存了档的交易日的涨停数 − 1（%）。封板成功率 = 涨停 ÷（涨停 + 炸板），同 cn.sentiment。

import type { DatasetCell, DatasetRow } from './wire/dataset'

/** 昨日涨停股今天涨跌幅的档界（%）：6 档 = 5 个界（待定，见文件头）。 */
export const PREV_EDGES: readonly number[] = [-5, 0, 3, 7, 9.5]
/** 总市值的档界（亿元）：6 档 = 5 个界（待定，见文件头）。 */
export const CAP_EDGES: readonly number[] = [50, 100, 300, 1000, 5000]
/** 资金面映射的涨跌幅半幅（%）：待测量（测量票 #2427），见文件头。 */
export const MONEY_HALF_RANGE = 3

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits
const clamp = (value: number) => Math.max(1, Math.min(10, value))

/** 落在第几档（0 起）：小于第一个界是 0，不小于最后一个界是 edges.length。 */
export const bandOf = (value: number, edges: readonly number[]): number => {
  let band = 0
  while (band < edges.length && value >= edges[band]!) band++
  return band
}

/** 技术面 1–10 分：上涨家数占比（0 到 1）线性映射。 */
export const techScore = (upShare: number): number => round(clamp(1 + 9 * upShare), 1)
/** 资金面 1–10 分：指数涨跌幅（%）线性映射。 */
export const moneyScore = (indexChange: number): number =>
  round(clamp(1 + (9 * (indexChange + MONEY_HALF_RANGE)) / (2 * MONEY_HALF_RANGE)), 1)

export type EarningsInput = {
  limitUp: readonly DatasetRow[]
  broken: readonly DatasetRow[]
  limitDown: readonly DatasetRow[]
  prevLimitUp: readonly DatasetRow[]
  /** 上一个存了档的交易日的涨停数；没有是 null。 */
  prevDayLimitUp: number | null
  /** 那天的全市场快照（cn.snapshot 的行）；没存是 null。 */
  snapshot: readonly DatasetRow[] | null
  /** 那天的涨跌分布（cn.breadth 的第一行）；没存是 null。 */
  breadth: DatasetRow | null
  /** 那天上证指数的涨跌幅（%）（存下的分时最后一点）；没有是 null。 */
  indexChange: number | null
}

/** 赚钱效应一天的行（cn.earnings 去掉 date、missing）。 */
export function earningsRow(input: EarningsInput): DatasetRow {
  const limitUp = input.limitUp.length
  const broken = input.broken.length
  const prev = input.prevLimitUp.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
  const prevBands = PREV_EDGES.map(() => 0).concat(0)
  for (const change of prev) prevBands[bandOf(change, PREV_EDGES)]!++
  const capSums = CAP_EDGES.map(() => 0).concat(0)
  const capCounts = capSums.map(() => 0)
  if (input.snapshot)
    for (const row of input.snapshot) {
      const cap = numberOf(row.marketCap)
      const change = numberOf(row.changePercent)
      // 停牌（没有成交量、涨跌幅 0）不算，同 cnMarketMetrics。
      if (cap === null || change === null || ((numberOf(row.volume) ?? 0) <= 0 && change === 0)) continue
      const band = bandOf(cap / 1e8, CAP_EDGES)
      capSums[band]! += change
      capCounts[band]!++
    }
  const rising = numberOf(input.breadth?.rising)
  const unchanged = numberOf(input.breadth?.unchanged)
  const falling = numberOf(input.breadth?.falling)
  const total = rising === null || unchanged === null || falling === null ? 0 : rising + unchanged + falling
  const upShare = rising !== null && total > 0 ? rising / total : null
  const tech = upShare === null ? null : techScore(upShare)
  const money = input.indexChange === null ? null : moneyScore(input.indexChange)
  const row: DatasetRow = {
    limitUp,
    limitUpGrowth:
      input.prevDayLimitUp !== null && input.prevDayLimitUp > 0
        ? round((limitUp / input.prevDayLimitUp - 1) * 100, 2)
        : null,
    limitDown: input.limitDown.length,
    broken,
    sealRate: limitUp + broken > 0 ? round((limitUp / (limitUp + broken)) * 100, 2) : null,
    prevLimitUpCount: input.prevLimitUp.length,
    prevLimitUpChange: prev.length > 0 ? round(prev.reduce((sum, value) => sum + value, 0) / prev.length, 2) : null,
    upShare: upShare === null ? null : round(upShare * 100, 2),
    indexChange: input.indexChange,
    techScore: tech,
    moneyScore: money,
    strengthScore: tech !== null && money !== null ? round((tech + money) / 2, 1) : null,
  }
  prevBands.forEach((count, index) => (row[`prevBand${index + 1}`] = prev.length > 0 ? count : null))
  capSums.forEach(
    (sum, index) =>
      (row[`capBand${index + 1}`] = input.snapshot && capCounts[index]! > 0 ? round(sum / capCounts[index]!, 2) : null),
  )
  return row
}

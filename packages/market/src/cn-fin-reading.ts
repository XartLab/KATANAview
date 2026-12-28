// SPDX-License-Identifier: AGPL-3.0-only
import {
  asOf,
  coreMetrics,
  lastYearPeriodEnd,
  type FinancialReport,
  type Metric,
  type MetricReason,
} from './cn-financials'
import type { CnReportType } from './wire/cn/financials'

// 自选「财务」列的读数（TSP C07 / W06）：报告版本 + 价格 + 截至哪天 → 一行十个数，每个数带用到的报告期、公告日与空的原因。纯函数、不带 DOM 与 Node。
// 点时、更正版、核心指标的口径在 cn-financials.ts；这里拼一行、算估值。PE(TTM) = 价 ÷（近四季归母净利 ÷ 最新一期总股本），近四季 = 最新累计 + 去年年报 − 去年同期累计，
// 拼不齐写 ttmIncomplete，合计 ≤ 0 写 loss；PB 取这天看得到的报告期最新一期的每股净资产。应披露期按法定截止日（一季报 4-30、中报 8-31、三季报 10-31、年报次年 4-30）。
// 金样例 cn-fin-reading.vectors.json 由 scripts/cn_fin_reading_reference.py 照同一口径跑出，单测逐位对上。

/** 十列的编号（顺序就是列的顺序）。 */
export const FIN_READING_KEYS = [
  'eps',
  'bps',
  'roe',
  'peTtm',
  'pb',
  'grossMargin',
  'netMargin',
  'revenueYoy',
  'netIncomeParentYoy',
  'debtRatio',
] as const
export type FinReadingKey = (typeof FIN_READING_KEYS)[number]

/**
 * 一个数为什么是空：missing 缺数、negativeBase / zeroBase 分母为负或为零（同 cn-financials.ts）；
 * noReports 这天还没有已公告的报告；loss 近四季归母净利 ≤ 0（PE 写「亏损」）；ttmIncomplete 拼不齐近四季；noPrice 没有价。
 */
export type FinReason = MetricReason | 'noReports' | 'loss' | 'ttmIncomplete' | 'noPrice'

/** 用到的一期：报告期末日与这一版的公告日（北京时间 YYYY-MM-DD）。 */
export type FinSource = { periodEnd: string; announceDate: string; revised: boolean }

/**
 * 一格：value 是数（比率是小数，0.123 是 12.3%；EPS、BPS 是元；PE、PB 是倍数）；空时写 reason。
 * sources 是算这个数用到的各期（同比是本期与去年同期，PE(TTM) 是最新一期、去年年报、去年同期）；missingPeriods 是缺的期。
 * derived：上游没给、按报表推算的（EPS、BPS、ROE，见 cn-financials.ts 的 coreMetrics）。
 * ttm：PE(TTM) 用的近四季归母净利合计（元）与每股（元），亏损时也给，悬停写出来。
 */
export type FinCell = {
  value: number | null
  reason?: FinReason
  derived?: true
  sources: FinSource[]
  missingPeriods?: string[]
  ttm?: { netIncomeParent: number; perShare: number | null }
}

/** 一行：latest 是这天看得到的最新一期（没有是 null）；due 是这天最新应披露的报告期，stale 是最新一期比它旧。 */
export type FinReading = {
  date: string | null
  latest: (FinSource & { reportType: CnReportType }) | null
  due: string | null
  stale: boolean
  cells: Record<FinReadingKey, FinCell>
}

/**
 * 交易日 date 最新应披露的报告期末日：法定截止日（含当天）严格早于 date 的最新一期。
 * 一季报与上一年的年报截止日同是 4-30，一季报的报告期更新，取一季报。
 */
export function duePeriodEnd(date: string): string {
  const year = Number(date.slice(0, 4))
  const monthDay = date.slice(5)
  if (monthDay > '10-31') return `${year}-09-30`
  if (monthDay > '08-31') return `${year}-06-30`
  if (monthDay > '04-30') return `${year}-03-31`
  return `${String(year - 1).padStart(4, '0')}-09-30`
}

const sourceOf = (report: FinancialReport): FinSource => ({
  periodEnd: report.periodEnd,
  announceDate: report.announceDate,
  revised: report.revised,
})

/** 核心指标 → 一格（空的原因照搬，推算的标出）。 */
const fromMetric = (metric: Metric, sources: FinSource[]): FinCell => ({
  value: metric.value,
  ...(metric.reason ? { reason: metric.reason } : {}),
  ...(metric.derived ? { derived: true as const } : {}),
  sources,
})

/** 近四季归母净利与 PE(TTM)。 */
function peTtm(visible: readonly FinancialReport[], latest: FinancialReport, price: number | null): FinCell {
  const byEnd = new Map(visible.map((report) => [report.periodEnd, report]))
  const needed =
    latest.reportType === 'annual'
      ? []
      : [
          `${String(Number(latest.periodEnd.slice(0, 4)) - 1).padStart(4, '0')}-12-31`,
          lastYearPeriodEnd(latest.periodEnd),
        ]
  const found = needed.map((end) => byEnd.get(end))
  const missingPeriods = needed.filter((_, index) => found[index] === undefined)
  const sources = [latest, ...found.filter((report) => report !== undefined)].map(sourceOf)
  if (missingPeriods.length) return { value: null, reason: 'ttmIncomplete', sources, missingPeriods }
  const income = [latest, ...found].map((report) => report?.values.netIncomeParent ?? null)
  if (income.some((value) => value === null)) return { value: null, reason: 'missing', sources }
  const [current, annual, same] = income as number[]
  const ttm = latest.reportType === 'annual' ? current : current + annual - same
  const shares = latest.values.totalShares ?? null
  const perShare = shares === null || shares <= 0 ? null : ttm / shares
  const withTtm = { sources, ttm: { netIncomeParent: ttm, perShare } }
  if (ttm <= 0) return { value: null, reason: 'loss', ...withTtm }
  if (perShare === null) return { value: null, reason: 'missing', ...withTtm }
  if (price === null || !(price > 0)) return { value: null, reason: 'noPrice', ...withTtm }
  return { value: price / perShare, ...withTtm }
}

/** PB = 价格 ÷ 每股净资产（上游给的，没给按报表推算）；每股净资产 ≤ 0 不算。 */
function pb(bps: Metric, sources: FinSource[], price: number | null): FinCell {
  const derived = bps.derived ? { derived: true as const } : {}
  if (bps.value === null) return { value: null, reason: bps.reason ?? 'missing', ...derived, sources }
  if (bps.value < 0) return { value: null, reason: 'negativeBase', ...derived, sources }
  if (bps.value === 0) return { value: null, reason: 'zeroBase', ...derived, sources }
  if (price === null || !(price > 0)) return { value: null, reason: 'noPrice', ...derived, sources }
  return { value: price / bps.value, ...derived, sources }
}

/**
 * 一只票在交易日 date 的财务读数。reports 是这一只票的全部报告版本（只放一只票的）（cn-financials.ts 的 reportsOf），price 是那天的价，
 * date 是北京时间的 YYYY-MM-DD（null 是不按日子挡，看全部已公开的，也不判 stale）。
 */
export function finReading(reports: readonly FinancialReport[], price: number | null, date: string | null): FinReading {
  const visible = asOf(reports, date)
  const latest = visible[0]
  const due = date === null ? null : duePeriodEnd(date)
  if (!latest) {
    const empty = (): FinCell => ({ value: null, reason: 'noReports', sources: [] })
    return {
      date,
      latest: null,
      due,
      stale: false,
      cells: Object.fromEntries(FIN_READING_KEYS.map((key) => [key, empty()])) as Record<FinReadingKey, FinCell>,
    }
  }
  const metrics = coreMetrics(visible, latest)
  const own = [sourceOf(latest)]
  // 同比：本期与去年同期；去年同期没公告的写出缺哪一期。
  const baseEnd = lastYearPeriodEnd(latest.periodEnd)
  const baseReport = visible.find((report) => report.periodEnd === baseEnd)
  const yoyCell = (metric: Metric): FinCell =>
    baseReport
      ? fromMetric(metric, [...own, sourceOf(baseReport)])
      : { ...fromMetric(metric, own), missingPeriods: [baseEnd] }
  return {
    date,
    latest: { ...sourceOf(latest), reportType: latest.reportType },
    due,
    stale: due !== null && latest.periodEnd < due,
    cells: {
      eps: fromMetric(metrics.eps, own),
      bps: fromMetric(metrics.bps, own),
      roe: fromMetric(metrics.roe, own),
      peTtm: peTtm(visible, latest, price),
      pb: pb(metrics.bps, own, price),
      grossMargin: fromMetric(metrics.grossMargin, own),
      netMargin: fromMetric(metrics.netMargin, own),
      revenueYoy: yoyCell(metrics.revenueYoy),
      netIncomeParentYoy: yoyCell(metrics.netIncomeParentYoy),
      debtRatio: fromMetric(metrics.debtRatio, own),
    },
  }
}

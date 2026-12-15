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

// 自选「财务」一组列的读数（#2851，TSP C07 / W06）：一只票的报告版本 + 价格 + 截至哪天 → 一行十个数，每个数带用到的报告期、公告日与空的原因。
// 纯函数，不带 DOM 与 Node，输入输出都是普通数据（以后要搬到 Rust）。点时、更正版、单季同比、核心指标的口径都在 cn-financials.ts，这里只拼一行、算估值。
// 口径照 tick-stock-panel（shy3130/tick-stock-panel@ee36b0f，MIT，2026-12-15 读），用 TypeScript 重写，没抄代码：
// - backend/app/backtest/fundamentals.py：PB = 当日原始收盘 ÷ 最新已公告每股净资产，每股净资产 ≤ 0 为空；公告日严格早于交易日才生效；
//   缺值为空不填 0；新一期某个数为空就是空，不拿上一期的顶（同文件 build_fundamental_matrices 的注释）。
//   跟 TSP 有意不同的两处（金样例里留着对不上的 3 例并写了 note，cn-fin-reading-scenario.json）：
//   ① PB 取「这天看得到的报告期最新的那一期」的每股净资产，不取「公告日最新的那一行」。TSP 用 join_asof 按公告日取，旧报告期的更正公告
//     晚于新一期时会拿到旧期（2024 年报 2025-06-10 更正，比 2025 一季报晚），拿旧期的净资产配今天的价不对；
//   ② 上游没给每股净资产时我们按 归母权益 ÷ 总股本 推算（标 derived，悬停卡写出来），TSP 留空。
// - backend/app/factors/registry.py 的 _financial 几行：ROE、毛利率、净利率、营收同比、归母净利同比、资产负债率都是「最新已公告」那一期的。
// - frontend/src/lib/watchlist-columns.ts：财务组十列（EPS、BPS、ROE、PE(TTM)、PB、毛利率、净利率、营收增速、净利增速、负债率）。
//   TSP 的 PE(TTM) 是外部插件给的现成数（app/plugins/fuyao/client.py），没有自己的算法；QuantDinger（OpenByteInc/QuantDinger@08da2f48，Apache-2.0）
//   后端的 pe_ratio 也是上游给的。下面的 TTM 拼法是我们按 #2851 定的：
// - PE(TTM) = 价格 ÷（近四个季度归母净利合计 ÷ 最新一期总股本）。近四季 = 最新一期累计 + 去年年报 − 去年同期累计（最新一期是年报时就是它自己）；
//   去年年报或去年同期没公告（新股上市不足四季、缺期）写 ttmIncomplete 与缺哪几期，不硬算；合计 ≤ 0 写 loss（界面写「亏损」，不写负 PE）。
// - 价格是调用方给的「那天」的价（自选行的现价；回放与拨时钟时是数据源时钟那天的价），没有价写 noPrice。
// - 报告期比「最新应披露期」旧时标 stale：应披露期按法定截止日（一季报 4-30、中报 8-31、三季报 10-31、年报次年 4-30；
//   《证券法》第七十九条与证监会《上市公司信息披露管理办法》第十三条，2026-12-15 读）严格早于这天的最新一期。
// 参考实现（Python，照同一口径另写）在 packages/market/scripts/cn_fin_reading_reference.py，它跑出 cn-fin-reading.vectors.json，单测逐位对上。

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

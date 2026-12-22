// SPDX-License-Identifier: AGPL-3.0-only
import { cnRefOf } from './cn-code'
import {
  coreMetrics,
  FINANCIAL_VALUE_FIELDS,
  lastYearPeriodEnd,
  previousPeriodEnd,
  reportTypeOf,
  yoy,
  yoyOf,
  type CoreMetric,
  type FinancialReport,
  type Metric,
  type MetricReason,
} from './cn-financials'
import { duePeriodEnd, type FinSource } from './cn-fin-reading'
import { boardOf, type Board } from './rules'
import { CN_BALANCE_FIELDS, CN_FLOW_FIELDS, CN_SHARE_FIELDS, type CnReportType } from './wire/cn/financials'

// AI 财务分析的取数口径（#3009，TSP C06）：Agent 只写结论和引用，数由平台按引用从 cn.financials 取，这里是「按引用取一个数」与生成前的覆盖说明。
// 纯函数、不带 DOM 与 Node；点时、单季、同比、核心指标的口径在 cn-financials.ts，这里只拼。
// 参考（只看思路，按我们的架构重写，没拷代码）：
// - TSP（shy3130/tick-stock-panel@2fcd397，MIT，2026-12-23 读）backend/app/services/financial_analyzer.py：每个表最多给模型最新 4 期原始行，
//   数由模型自己抄进报告，不标出处，也不换单季；我们给模型的是可引的「科目 × 报告期 × 口径 × 量度」，数由这里算、带报告期与公告日。
//   风险警示照 backend/app/price_limits.py 的 is_risk_warning_name（名称含 ST），我们只认简称开头的 ST / *ST / SST / S*ST（见 riskWarningOf）；
//   北交所 TSP 的 ext_data.py normalize_symbol 把非 6 开头的 6 位代码一律当深市，我们按代码段认（cn-code.ts 的 cnRefOf）。
// - QuantDinger（OpenByteInc/QuantDinger@3a8289f，Apache-2.0，2026-12-23 读）backend_api_python/app/services/fast_analysis_fundamentals.py：
//   给模型的每个指标都带单位、报告期类型、报告期末日与来源，季度、TTM、年报不混着写；我们照这个思路让每个数都带口径与报告期。
// 口径：
// - 单季 = 本期累计 − 同年上一期累计（cn-financials.ts 的 singleQuarter）；一季报就是单季。
// - 同比 =（本期 − 去年同一报告期）÷ 去年同一报告期，同一口径（累计比累计、单季比单季）；基数 ≤ 0 不算（写原因，不拿绝对值当分母）。
// - 环比只对单季：（本季单季 − 上一季单季）÷ 上一季单季，一季报的上一季是去年四季度（去年年报累计 − 去年三季报累计）；基数 ≤ 0 不算。
//   累计口径不做环比（年初累计逐季变大，比出来只是季节）。时点科目（资产负债表、股本、每股净资产）的环比是期末对上一季末。
// 金样例 cn-fin-analysis.vectors.json 由 packages/market/scripts/cn_fin_analysis_reference.py 照同一口径跑出（TSP 后端依赖 polars，本机跑不了，按公式另写），单测逐位对上。

/** 量度：原值、同比、环比。 */
export const FIN_MEASURES = ['value', 'yoy', 'qoq'] as const
export type FinMeasure = (typeof FIN_MEASURES)[number]
/** 口径：年初累计、单季。时点科目不分（写了也按期末算）。 */
export const FIN_BASES = ['cumulative', 'quarter'] as const
export type FinBasis = (typeof FIN_BASES)[number]

/** 一处引用：报表科目某一期某个口径的某个量度，或某一期的核心指标（累计口径）。period 是报告期末日。 */
export type FinFactRef =
  | { field: string; period: string; basis?: FinBasis; measure?: FinMeasure }
  | { metric: CoreMetric; period: string }

/** 怎么写这个数：金额（元）、股数、每股（元）、比率（小数）、倍数。同比、环比都是比率。 */
export type FinFactKind = 'money' | 'shares' | 'perShare' | 'ratio' | 'times'

/** 空的原因：同 cn-financials.ts 的三种，加上这一期看不到（noPeriod）、单季缺上一期累计（missingPrevious）、不认识的科目（unknownField）。 */
export type FinFactReason = MetricReason | 'noPeriod' | 'missingPrevious' | 'unknownField'

/** 用到的一期：报告期、公告日、更正版、报告类型。 */
export type FinFactSource = FinSource & { reportType: CnReportType }

/**
 * 按引用取到的一个数。value 是 null 时写 reason；sources 是算它用到的各期（同比是本期与去年同期，环比是本季与上一季，
 * 单季原值是本期与同年上一期）；basis 是实际用的口径（时点科目是 point）；change 是同比 / 环比（界面按涨跌色上色）。
 */
export type FinFact = {
  value: number | null
  reason?: FinFactReason
  kind: FinFactKind
  basis: FinBasis | 'point'
  change: boolean
  derived?: true
  sources: FinFactSource[]
}

const FLOW: ReadonlySet<string> = new Set(CN_FLOW_FIELDS)
const PER_SHARE: ReadonlySet<string> = new Set(['eps', 'bps'])
const SHARES: ReadonlySet<string> = new Set(CN_SHARE_FIELDS)
const VALUE_FIELDS: ReadonlySet<string> = new Set(FINANCIAL_VALUE_FIELDS)

/** 时点科目：资产负债表、股本、每股净资产（不分累计与单季）。 */
export const isPointField = (field: string): boolean =>
  (CN_BALANCE_FIELDS as readonly string[]).includes(field) || SHARES.has(field) || field === 'bps'

const kindOfField = (field: string): FinFactKind =>
  field === 'roe' ? 'ratio' : PER_SHARE.has(field) ? 'perShare' : SHARES.has(field) ? 'shares' : 'money'

const kindOfMetric = (metric: CoreMetric): FinFactKind =>
  metric === 'eps' || metric === 'bps' ? 'perShare' : metric === 'cashToProfit' ? 'times' : 'ratio'

const sourceOf = (report: FinancialReport): FinFactSource => ({
  periodEnd: report.periodEnd,
  announceDate: report.announceDate,
  revised: report.revised,
  reportType: report.reportType,
})

/** 上一个季末（跨年）：一季报的上一季是去年 12-31。 */
export function previousQuarterEnd(periodEnd: string): string | null {
  const type = reportTypeOf(periodEnd)
  if (type === null) return null
  return type === 'q1'
    ? `${String(Number(periodEnd.slice(0, 4)) - 1).padStart(4, '0')}-12-31`
    : previousPeriodEnd(periodEnd)
}

/** 一只票（每期一版）的两种口径：累计（asOf 的结果）与单季（singleQuarter 的结果），都从新到旧。 */
export type FinBook = { cumulative: readonly FinancialReport[]; quarter: readonly FinancialReport[] }

const at = (reports: readonly FinancialReport[], period: string) => reports.find((item) => item.periodEnd === period)

/** 原值：roe 是上游的 %，换成小数（0.123 是 12.3%）。 */
const raw = (report: FinancialReport, field: string): number | null => {
  const value = report.values[field] ?? null
  return value !== null && field === 'roe' ? value / 100 : value
}

const fromMetric = (metric: Metric): Pick<FinFact, 'value' | 'reason' | 'derived'> => ({
  value: metric.value,
  ...(metric.reason ? { reason: metric.reason } : {}),
  ...(metric.derived ? { derived: true as const } : {}),
})

/** 按一处引用取数（口径见文件头）。 */
export function finFact(book: FinBook, ref: FinFactRef): FinFact {
  if ('metric' in ref) {
    const kind = kindOfMetric(ref.metric)
    // 资产负债率、每股净资产是期末时点数；别的核心指标按年初累计（cn-financials.ts 的 coreMetrics）。
    const basis = ref.metric === 'debtRatio' || ref.metric === 'bps' ? 'point' : 'cumulative'
    const change = ref.metric === 'revenueYoy' || ref.metric === 'netIncomeParentYoy'
    const report = at(book.cumulative, ref.period)
    if (!report) return { value: null, reason: 'noPeriod', kind, basis, change, sources: [] }
    const base = change ? at(book.cumulative, lastYearPeriodEnd(report.periodEnd)) : undefined
    return {
      ...fromMetric(coreMetrics(book.cumulative, report)[ref.metric]),
      kind,
      basis,
      change,
      sources: [report, ...(base ? [base] : [])].map(sourceOf),
    }
  }
  const { field, period } = ref
  const measure = ref.measure ?? 'value'
  const point = isPointField(field)
  const flow = FLOW.has(field)
  // 环比只对单季（流量科目）：写了累计也按单季算。roe 是累计口径的比率，不分单季，一律按累计。
  const basis: FinFact['basis'] = point
    ? 'point'
    : !flow
      ? 'cumulative'
      : measure === 'qoq'
        ? 'quarter'
        : (ref.basis ?? 'cumulative')
  const change = measure !== 'value'
  const kind = change ? 'ratio' : kindOfField(field)
  if (!VALUE_FIELDS.has(field)) return { value: null, reason: 'unknownField', kind, basis, change, sources: [] }
  const quarterly = basis === 'quarter' && flow
  const reports = quarterly ? book.quarter : book.cumulative
  const report = at(reports, period)
  if (!report) return { value: null, reason: 'noPeriod', kind, basis, change, sources: [] }
  const cumulativeOf = (end: string | null) => (end === null ? undefined : at(book.cumulative, end))
  if (measure === 'value') {
    // roe 是累计口径的比率，单季不相减（cn-financials.ts 的 singleQuarter 写 null）。
    const value = raw(report, field)
    const before = quarterly ? cumulativeOf(previousPeriodEnd(period)) : undefined
    const sources = [report, ...(before ? [before] : [])].map(sourceOf)
    if (value !== null) return { value, kind, basis, change, sources }
    return {
      value: null,
      reason: quarterly && report.missingPrevious ? 'missingPrevious' : 'missing',
      kind,
      basis,
      change,
      sources,
    }
  }
  const baseEnd = measure === 'yoy' ? lastYearPeriodEnd(period) : previousQuarterEnd(period)
  const base = baseEnd === null ? undefined : at(reports, baseEnd)
  // 单季是两份累计相减：本期与基期各自的同年上一期累计也是用到的报告，一起记下（去重，按 本期、本期的上一期、基期、基期的上一期）。
  const used = quarterly
    ? [
        report,
        cumulativeOf(previousPeriodEnd(period)),
        base,
        base ? cumulativeOf(previousPeriodEnd(base.periodEnd)) : undefined,
      ]
    : [report, base]
  const sources = [...new Map(used.flatMap((item) => (item ? [[item.periodEnd, item] as const] : []))).values()].map(
    sourceOf,
  )
  if (quarterly && (report.missingPrevious || base?.missingPrevious))
    return { value: null, reason: 'missingPrevious', kind, basis, change, sources }
  // 变化率按上游的原值算（roe 不先换小数，跟 yoyOf 一样，比出来的率不受单位影响）。
  const metric =
    measure === 'yoy'
      ? yoyOf(reports, report, field)
      : yoy(report.values[field] ?? null, base ? (base.values[field] ?? null) : null)
  return { ...fromMetric(metric), kind, basis, change, sources }
}

/** 覆盖说明看几期：八期是两年的季报（同 financials-model.ts 报告期对比的上限），单季同比、环比都够用。 */
export const COVERAGE_WINDOW = 8

/**
 * 生成前的覆盖说明：最新一期往回 window 个季末里，哪几期看得到、缺哪几期。
 * - missing：窗口里、最早一期之后却没有的（中间断了的）；
 * - before：窗口里早于这只票最早一期的个数（新上市或源只给到这里，不算缺，单写）；
 * - due / stale：交易日 date 最新应披露的报告期（法定截止日，cn-fin-reading.ts 的 duePeriodEnd）与最新一期是不是比它旧。
 */
export type FinCoverage = {
  latest: FinFactSource | null
  present: FinFactSource[]
  missing: string[]
  before: number
  total: number
  byType: Record<CnReportType, number>
  due: string | null
  stale: boolean
}

export function periodCoverage(
  cumulative: readonly FinancialReport[],
  date: string | null,
  window = COVERAGE_WINDOW,
): FinCoverage {
  const byType: Record<CnReportType, number> = { q1: 0, h1: 0, q3: 0, annual: 0 }
  for (const report of cumulative) byType[report.reportType] += 1
  const due = date === null ? null : duePeriodEnd(date)
  const latest = cumulative[0]
  if (!latest) return { latest: null, present: [], missing: [], before: 0, total: 0, byType, due, stale: false }
  const earliest = cumulative.at(-1)!.periodEnd
  const expected: string[] = []
  let end: string | null = latest.periodEnd
  while (end !== null && expected.length < window) {
    expected.push(end)
    end = previousQuarterEnd(end)
  }
  const present: FinFactSource[] = []
  const missing: string[] = []
  let before = 0
  for (const period of expected) {
    const report = at(cumulative, period)
    if (report) present.push(sourceOf(report))
    else if (period < earliest) before += 1
    else missing.push(period)
  }
  return {
    latest: sourceOf(latest),
    present,
    missing,
    before,
    total: cumulative.length,
    byType,
    due,
    stale: due !== null && latest.periodEnd < due,
  }
}

/** 风险警示：*ST、S*ST 是退市风险警示；ST、SST 是其他风险警示。只认简称开头（上市规则的前缀写法，条号待核对），不认名字中间的字母。 */
export function riskWarningOf(name: string | null): 'st' | 'delist_risk' | null {
  const text = (name ?? '').trim().toUpperCase()
  if (/^S?\*ST/.test(text)) return 'delist_risk'
  if (/^S?ST/.test(text)) return 'st'
  return null
}

/** 认一只 A 股：代码的写法归一（cnRefOf）、交易所、板块。北交所的旧代码段（43、83、87、88）也算北交所，板块写 bse。认不出是 null。 */
export function cnSecurityOf(text: string): { ref: string; venue: string; board: Board | null } | null {
  const ref = cnRefOf(text)
  if (ref === null) return null
  const [code, venue] = ref.split('.')
  return { ref, venue, board: venue === 'BJSE' ? 'bse' : boardOf(venue, code) }
}

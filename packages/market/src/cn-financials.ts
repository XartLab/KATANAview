// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from './wire/dataset'
import {
  CN_BALANCE_FIELDS,
  CN_CASH_FLOW_FIELDS,
  CN_FLOW_FIELDS,
  CN_INCOME_FIELDS,
  CN_REPORT_TYPES,
  CN_SHARE_FIELDS,
  CN_UPSTREAM_METRIC_FIELDS,
  type CnReportType,
} from './wire/cn/financials'

// A 股财务报表的算法（#2756，TSP C01–C03）：点时可见（asOf）、累计转单季、同比、核心指标。服务、模拟源、界面共用这一份，口径只写一处。
// 口径照 tick-stock-panel（shy3130/tick-stock-panel@51f09291，MIT，2026-12-06 读）用 TypeScript 重写，没抄代码：
// - 点时：backend/app/backtest/fundamentals.py 的文件头与 build_fundamental_matrices（searchsorted side="right"）：
//   一个数只在严格晚于公告日的交易日生效（公告多在盘后发，保守取 T+1）。所以交易日 D 只看得到 announceDate < D 的版本。
//   QuantDinger（OpenByteInc/QuantDinger@08da2f48，Apache-2.0）的 strategy_v2/factor_research.py 取 frame.index <= timestamp（当天就算），我们照 TSP 取严格小于。
// - 同一期有几版（更正公告）：TSP 的 financial_sync.py 合并历史时同期取公告日最新的那一版；我们只在 D 之前已公开的版本里取最新的，更正公告当天看到的仍是旧版。
// - 缺的是 null，不填 0（fundamentals.py 文件头：资产负债率 0 会被当成最优杠杆）；分母 ≤ 0 的比率、同比也写 null 并给原因。
// - 单季：利润表、现金流量表上游是年初累计，单季 = 本期累计 − 同一年上一期累计；一季报本身就是单季，跨年不减；上一期缺了就算不出（不拿更早的凑）。
// - 同比：跟去年同一报告期、同一口径（累计比累计，单季比单季）；去年同期 ≤ 0 写 null（基数为负 / 为零），不照有的软件拿绝对值当分母。
// 参考实现（Python，照同一口径另写一份）在 packages/market/scripts/cn_financials_reference.py，它跑出 cn-financials.vectors.json，单测逐位对上。

/** 一份报告的一版：日期是北京时间的 YYYY-MM-DD，values 是数据集里的数（缺的是 null）。 */
export type FinancialReport = {
  symbol: string
  periodEnd: string
  announceDate: string
  reportType: CnReportType
  revised: boolean
  values: Readonly<Record<string, number | null>>
  /** 单季口径里：上一期累计缺了，流量科目的单季算不出（null）。 */
  missingPrevious?: true
}

/** 数据集里带数的列（报表科目、股本、上游指标）。 */
export const FINANCIAL_VALUE_FIELDS: readonly string[] = [
  ...CN_INCOME_FIELDS,
  ...CN_BALANCE_FIELDS,
  ...CN_CASH_FLOW_FIELDS,
  ...CN_SHARE_FIELDS,
  ...CN_UPSTREAM_METRIC_FIELDS,
]

const FLOW: ReadonlySet<string> = new Set(CN_FLOW_FIELDS)
const BEIJING = 8 * 3_600_000

/** 毫秒 → 北京时间的日期。UTC 0 点（日期写法的约定）与北京时间的钟点都落在同一天。 */
export const beijingDate = (time: number): string => new Date(time + BEIJING).toISOString().slice(0, 10)

/** 报告期末日 → 报告类型；不是季末的是 null。 */
export function reportTypeOf(periodEnd: string): CnReportType | null {
  const monthDay = periodEnd.slice(5)
  return monthDay === '03-31'
    ? 'q1'
    : monthDay === '06-30'
      ? 'h1'
      : monthDay === '09-30'
        ? 'q3'
        : monthDay === '12-31'
          ? 'annual'
          : null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 数据集的行 → 报告。认不出的行（没有报告期末日或公告日、报告期末不是季末）不收，个数在 dropped 里（界面写「另有 N 行认不出」，不悄悄少）。
 * reportType 上游没给或给错时按报告期末日推。
 */
export function reportsOf(rows: readonly DatasetRow[]): { reports: FinancialReport[]; dropped: number } {
  const reports: FinancialReport[] = []
  let dropped = 0
  for (const row of rows) {
    const end = num(row.periodEnd)
    const announced = num(row.announceDate)
    const periodEnd = end === null ? null : beijingDate(end)
    const inferred = periodEnd === null ? null : reportTypeOf(periodEnd)
    if (periodEnd === null || announced === null || inferred === null) {
      dropped += 1
      continue
    }
    const given = row.reportType
    const reportType = (CN_REPORT_TYPES as readonly unknown[]).includes(given) ? (given as CnReportType) : inferred
    reports.push({
      symbol: typeof row.symbol === 'string' ? row.symbol : '',
      periodEnd,
      announceDate: beijingDate(announced),
      reportType,
      revised: row.revised === true,
      values: Object.fromEntries(FINANCIAL_VALUE_FIELDS.map((name) => [name, num(row[name])])),
    })
  }
  return { reports, dropped }
}

/**
 * 交易日 date（YYYY-MM-DD）看得到的报告：每个报告期只留 announceDate < date 的版本里最新公开的那一版（同一天公开的两版取更正版，再取后来的那一行）。
 * date 是 null 时不按日子挡（看全部已公开的，每期取最新一版）。结果按报告期从新到旧。
 */
export function asOf(reports: readonly FinancialReport[], date: string | null): FinancialReport[] {
  const latest = new Map<string, FinancialReport>()
  for (const report of reports) {
    if (date !== null && !(report.announceDate < date)) continue
    const key = `${report.symbol} ${report.periodEnd}`
    const held = latest.get(key)
    if (
      !held ||
      report.announceDate > held.announceDate ||
      (report.announceDate === held.announceDate && (report.revised || !held.revised))
    )
      latest.set(key, report)
  }
  return [...latest.values()].toSorted((a, b) =>
    a.periodEnd === b.periodEnd ? a.symbol.localeCompare(b.symbol) : a.periodEnd < b.periodEnd ? 1 : -1,
  )
}

/** 同一年的上一期报告期末日；一季报没有（单季就是它自己）。 */
export function previousPeriodEnd(periodEnd: string): string | null {
  const year = periodEnd.slice(0, 4)
  const type = reportTypeOf(periodEnd)
  return type === 'h1' ? `${year}-03-31` : type === 'q3' ? `${year}-06-30` : type === 'annual' ? `${year}-09-30` : null
}

/** 去年同一报告期的期末日。 */
export const lastYearPeriodEnd = (periodEnd: string): string =>
  `${String(Number(periodEnd.slice(0, 4)) - 1).padStart(4, '0')}${periodEnd.slice(4)}`

/**
 * 累计 → 单季：输入是 asOf 的结果（每期一版）。流量科目（利润表、现金流量表、每股收益）减去同一年上一期的累计；一季报不变；
 * 上一期不在输入里时流量科目是 null，并标 missingPrevious。时点科目（资产负债表、股本、每股净资产）照旧。
 * roe 是累计口径的比率，单季不能相减，写 null（核心指标卡只用累计口径）。
 */
export function singleQuarter(reports: readonly FinancialReport[]): FinancialReport[] {
  const byEnd = new Map(reports.map((report) => [`${report.symbol} ${report.periodEnd}`, report]))
  return reports.map((report) => {
    const previousEnd = previousPeriodEnd(report.periodEnd)
    if (previousEnd === null) return { ...report, values: { ...report.values, roe: null } }
    const previous = byEnd.get(`${report.symbol} ${previousEnd}`)
    const values: Record<string, number | null> = {}
    for (const [name, value] of Object.entries(report.values)) {
      if (name === 'roe') values[name] = null
      else if (!FLOW.has(name)) values[name] = value
      else {
        const before = previous?.values[name] ?? null
        values[name] = value === null || before === null ? null : value - before
      }
    }
    return previous ? { ...report, values } : { ...report, values, missingPrevious: true }
  })
}

/** 一个比率或同比算不出时的原因：缺数、分母为负、分母为零。 */
export type MetricReason = 'missing' | 'negativeBase' | 'zeroBase'
/** 一个指标：值（比率是小数，0.123 是 12.3%）；算不出时值是 null、写原因；derived 是上游没给、按报表推算的。 */
export type Metric = { value: number | null; reason?: MetricReason; derived?: true }

const missing: Metric = { value: null, reason: 'missing' }

/** 分子 ÷ 分母；分母 ≤ 0 不算（写原因）。 */
export function ratio(numerator: number | null, denominator: number | null): Metric {
  if (numerator === null || denominator === null) return missing
  if (denominator < 0) return { value: null, reason: 'negativeBase' }
  if (denominator === 0) return { value: null, reason: 'zeroBase' }
  return { value: numerator / denominator }
}

/** 同比：（本期 − 去年同期）÷ 去年同期；去年同期 ≤ 0 不算。 */
export function yoy(current: number | null, base: number | null): Metric {
  if (current === null || base === null) return missing
  return ratio(current - base, base)
}

/** reports（同一口径、每期一版）里 report 那一期的 field 对去年同期的同比。 */
export function yoyOf(reports: readonly FinancialReport[], report: FinancialReport, field: string): Metric {
  const baseEnd = lastYearPeriodEnd(report.periodEnd)
  const base = reports.find((item) => item.symbol === report.symbol && item.periodEnd === baseEnd)
  return yoy(report.values[field] ?? null, base?.values[field] ?? null)
}

/** 核心指标（TSP StockFinancialDetail 的「核心指标」页挑的九项，名字是我们的）。 */
export const CORE_METRICS = [
  'eps',
  'bps',
  'roe',
  'grossMargin',
  'netMargin',
  'revenueYoy',
  'netIncomeParentYoy',
  'debtRatio',
  'cashToProfit',
] as const
export type CoreMetric = (typeof CORE_METRICS)[number]

const derived = (metric: Metric): Metric => (metric.value === null ? metric : { ...metric, derived: true })

/**
 * 一期的核心指标。reports 是累计口径、每期一版（asOf 的结果），report 是其中一期。
 * - EPS、BPS、ROE 先用上游给的；没给的按报表推算并标 derived：EPS = 归母净利 ÷ 总股本，BPS = 归母权益 ÷ 总股本，ROE = 归母净利 ÷ 期末归母权益（摊薄，不是加权）。
 * - ROE、EPS 是年初累计，不年化（一季报的 ROE 约是全年的四分之一）。
 * - 毛利率 =（营业收入 − 营业成本）÷ 营业收入；净利率 = 净利润 ÷ 营业收入；资产负债率 = 总负债 ÷ 总资产；
 *   经营现金流 / 净利润 = 经营活动现金流净额 ÷ 净利润（净利润 ≤ 0 不算）；营收、归母净利同比是累计对累计。
 */
export function coreMetrics(reports: readonly FinancialReport[], report: FinancialReport): Record<CoreMetric, Metric> {
  const v = (name: string) => report.values[name] ?? null
  const upstream = (name: string, scale = 1): Metric | null => {
    const value = v(name)
    return value === null ? null : { value: value / scale }
  }
  const revenue = v('revenue')
  const cost = v('operatingCost')
  return {
    eps: upstream('eps') ?? derived(ratio(v('netIncomeParent'), v('totalShares'))),
    bps: upstream('bps') ?? derived(ratio(v('equityParent'), v('totalShares'))),
    roe: upstream('roe', 100) ?? derived(ratio(v('netIncomeParent'), v('equityParent'))),
    grossMargin: revenue === null || cost === null ? missing : ratio(revenue - cost, revenue),
    netMargin: ratio(v('netIncome'), revenue),
    revenueYoy: yoyOf(reports, report, 'revenue'),
    netIncomeParentYoy: yoyOf(reports, report, 'netIncomeParent'),
    debtRatio: ratio(v('totalLiabilities'), v('totalAssets')),
    cashToProfit: ratio(v('operatingCashFlow'), v('netIncome')),
  }
}

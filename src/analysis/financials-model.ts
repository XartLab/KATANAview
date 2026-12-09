// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  asOf,
  beijingDate,
  coreMetrics,
  reportsOf,
  singleQuarter,
  yoy,
  yoyOf,
  type CoreMetric,
  type FinancialReport,
  type Metric,
} from '@katanaview/market/cn-financials'
import type { CnReportType } from '@katanaview/market/wire/cn/financials'
import type { DatasetRow } from '@katanaview/market/wire/dataset'

// 财务分析的视图模型（#2756，TSP C01–C03）：数据集 cn.financials 的行 + 交易日 → 指标卡、三表（报告期为列、科目为行）、报告期对比。
// 算法（点时、单季、同比、核心指标）只在市场包 cn-financials.ts 一处；这里只挑科目、定单位、算对比的差额，不另写口径。
// 页面的信息结构照 TSP 的 frontend/src/components/financials/StockFinancialDetail.tsx（shy3130/tick-stock-panel@51f09291，MIT，2026-12-06 读：
// 头部报告期与公告日、核心指标 / 利润表 / 资产负债表 / 现金流量表 / 股本几页），科目挑法照它的 FIELD_DEFS，没抄代码；
// 跟它不同：它一页只铺最新几期的竖表，我们是报告期为列的横表（可横向滚、首列冻结），加累计 / 单季、同比着色与报告期对比。

export type StatementId = 'income' | 'balance' | 'cashFlow'
export type Basis = 'cumulative' | 'quarter'
/** 科目的写法：金额（元，按行挑万 / 亿）、每股（元）、股本（股，按行挑万股 / 亿股）、比率（小数）。 */
export type LineKind = 'money' | 'perShare' | 'shares' | 'ratio'
export type Line = { field: string; label: () => string; kind: LineKind; strong?: boolean; indent?: boolean }

const line = (field: string, label: () => string, kind: LineKind = 'money', extra: Partial<Line> = {}): Line => ({
  field,
  label,
  kind,
  ...extra,
})

/** 三张表各列哪些科目、什么次序（照 TSP FIELD_DEFS 的挑法，按利润的来路排）。 */
export const STATEMENTS: Readonly<Record<StatementId, readonly Line[]>> = {
  income: [
    line('revenue', () => t`营业总收入`, 'money', { strong: true }),
    line('operatingCost', () => t`营业成本`, 'money', { indent: true }),
    line('sellingExpense', () => t`销售费用`, 'money', { indent: true }),
    line('adminExpense', () => t`管理费用`, 'money', { indent: true }),
    line('rdExpense', () => t`研发费用`, 'money', { indent: true }),
    line('financeExpense', () => t`财务费用`, 'money', { indent: true }),
    line('operatingProfit', () => t`营业利润`, 'money', { strong: true }),
    line('totalProfit', () => t`利润总额`),
    line('incomeTax', () => t`所得税`, 'money', { indent: true }),
    line('netIncome', () => t`净利润`, 'money', { strong: true }),
    line('netIncomeParent', () => t`归母净利润`, 'money', { strong: true }),
    line('netIncomeDeducted', () => t`扣非归母净利润`),
    line('eps', () => t`基本每股收益`, 'perShare'),
  ],
  balance: [
    line('totalAssets', () => t`总资产`, 'money', { strong: true }),
    line('currentAssets', () => t`流动资产`, 'money', { indent: true }),
    line('cash', () => t`货币资金`, 'money', { indent: true }),
    line('receivables', () => t`应收账款`, 'money', { indent: true }),
    line('inventory', () => t`存货`, 'money', { indent: true }),
    line('totalLiabilities', () => t`总负债`, 'money', { strong: true }),
    line('currentLiabilities', () => t`流动负债`, 'money', { indent: true }),
    line('equityParent', () => t`归母所有者权益`, 'money', { strong: true }),
    line('totalEquity', () => t`所有者权益合计`),
    line('totalShares', () => t`总股本`, 'shares'),
    line('floatShares', () => t`流通股本`, 'shares'),
    line('bps', () => t`每股净资产`, 'perShare'),
  ],
  cashFlow: [
    line('operatingCashFlow', () => t`经营活动现金流净额`, 'money', { strong: true }),
    line('investingCashFlow', () => t`投资活动现金流净额`),
    line('financingCashFlow', () => t`筹资活动现金流净额`),
    line('capex', () => t`购建长期资产支付的现金`, 'money', { indent: true }),
    line('netCashChange', () => t`现金净增加额`, 'money', { strong: true }),
  ],
}

/** 资产负债表是时点数：不分累计与单季。 */
export const hasBasis = (statement: StatementId): boolean => statement !== 'balance'

/** 报告类型的叫法。 */
export const reportTypeName = (type: CnReportType): string =>
  type === 'q1' ? t`一季报` : type === 'h1' ? t`中报` : type === 'q3' ? t`三季报` : t`年报`

/** 「2026 三季报」。 */
export const periodName = (report: Pick<FinancialReport, 'periodEnd' | 'reportType'>): string =>
  `${report.periodEnd.slice(0, 4)} ${reportTypeName(report.reportType)}`

/** 一个时点在这只票上能看到的全部：累计口径（每期一版，从新到旧）、单季口径、没收的行、还没到公布日的期。 */
export type FinancialsAt = {
  cumulative: FinancialReport[]
  quarter: FinancialReport[]
  /** 认不出的行（不是季末、缺公告日）。 */
  dropped: number
  /** 表里有、但在 date 当天及以后才公布的：period 是整期还看不到，revision 是这期有更正版但还没生效（看到的是旧版）。 */
  pending: { periodEnd: string; announceDate: string; kind: 'period' | 'revision' }[]
}

/** 数据集的行 + 交易日（北京时间 YYYY-MM-DD；null 是不按日子挡）→ 那天能看到的。 */
export function financialsAt(rows: readonly DatasetRow[], date: string | null): FinancialsAt {
  const { reports, dropped } = reportsOf(rows)
  const cumulative = asOf(reports, date)
  const visible = new Map(cumulative.map((report) => [report.periodEnd, report]))
  const pending: FinancialsAt['pending'] = []
  for (const report of reports) {
    if (date === null || report.announceDate < date) continue
    const seen = visible.get(report.periodEnd)
    pending.push({ periodEnd: report.periodEnd, announceDate: report.announceDate, kind: seen ? 'revision' : 'period' })
  }
  pending.sort((a, b) => (a.announceDate < b.announceDate ? -1 : a.announceDate > b.announceDate ? 1 : 0))
  return { cumulative, quarter: singleQuarter(cumulative), dropped, pending }
}

/** 取表时刻 → 点时用的交易日（北京时间的日子）。 */
export const pitDate = (time: number | null): string | null => (time === null ? null : beijingDate(time))

/** 表里一格：值、同口径的同比、空着的原因。 */
export type Cell = { value: number | null; yoy: Metric; why: 'missing' | 'missingPrevious' | null }

/** 一个科目在一期上的格（reports 是同一口径、每期一版）。 */
export function cellOf(reports: readonly FinancialReport[], report: FinancialReport, field: string): Cell {
  const value = report.values[field] ?? null
  const why = value !== null ? null : report.missingPrevious ? 'missingPrevious' : 'missing'
  return { value, yoy: yoyOf(reports, report, field), why }
}

/** 一行的单位：按这一行绝对值最大的数挑（同一行各期同一个单位，好比大小）。 */
export type Scale = { divisor: number; unit: string }

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 万、亿、元、股是中国市场的计数单位（同 KatanaUI 的 formatCnAmount），不算界面文案
const UNITS = { yi: '亿', wan: '万', yuan: '元', share: '股' } as const

export function scaleOf(kind: LineKind, values: readonly (number | null)[]): Scale {
  if (kind === 'ratio') return { divisor: 0.01, unit: '%' }
  if (kind === 'perShare') return { divisor: 1, unit: UNITS.yuan }
  const max = values.reduce<number>((top, value) => (value === null ? top : Math.max(top, Math.abs(value))), 0)
  const tail = kind === 'shares' ? UNITS.share : UNITS.yuan
  if (max >= 1e8) return { divisor: 1e8, unit: `${UNITS.yi}${tail}` }
  if (max >= 1e4) return { divisor: 1e4, unit: `${UNITS.wan}${tail}` }
  return { divisor: 1, unit: tail }
}

const MINUS = '−'
const grouped = (text: string) => text.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** 按单位写数：千分位、两位小数（每股写到小数点后两位，不到 1 元的写三位）；负数用 −，signed 的正数带 +。 */
export function numberText(
  value: number,
  scale: Scale,
  { signed = false, kind }: { signed?: boolean; kind?: LineKind } = {},
): string {
  const scaled = value / scale.divisor
  const digits = kind === 'perShare' && Math.abs(scaled) < 1 ? 3 : 2
  const [int, frac] = Math.abs(scaled).toFixed(digits).split('.')
  const body = `${grouped(int)}.${frac}`
  const zero = Number(body.replaceAll(',', '')) === 0
  return zero ? body : scaled < 0 ? `${MINUS}${body}` : signed ? `+${body}` : body
}

/** 比率（小数）写成百分数：两位小数，signed 的带正负号。 */
export const percentText = (value: number, signed = false): string =>
  `${numberText(value, { divisor: 0.01, unit: '%' }, { signed })}%`

/** 同比、变化率的颜色：A 股的涨红跌绿（token 的 up / down，跟设置走）；0 与算不出的不上色。 */
export const toneOf = (value: number | null): 'up' | 'down' | null =>
  value === null || value === 0 ? null : value > 0 ? 'up' : 'down'

/** 按写出来的字上色：写出来是 0（0.00%、0.00 个百分点）的不上色，免得浮点的零头（38.000001 − 38）染成红绿（2026-12-06 第二轮看图）。 */
export const toneOfShown = (value: number | null, shown: string): 'up' | 'down' | null =>
  /[1-9]/.test(shown) ? toneOf(value) : null

/** 算不出的原因怎么说（格子悬停与指标卡下面的小字）。 */
export function reasonText(reason: Metric['reason'] | Cell['why']): string {
  if (reason === 'negativeBase') return t`基数为负，不算`
  if (reason === 'zeroBase') return t`基数为零，不算`
  if (reason === 'missingPrevious') return t`缺上一期，单季算不出`
  return t`上游没给`
}

/** 核心指标卡：名字、怎么写（比率、每股）、要不要按正负上色（同比才上色）。 */
export const METRIC_CARDS: readonly {
  id: CoreMetric
  label: () => string
  /** 卡上写短名（窄格三列放得下），悬停看全名与口径。 */
  title: () => string
  kind: 'ratio' | 'perShare' | 'times'
  toned?: true
}[] = [
  { id: 'eps', label: () => t`EPS`, title: () => t`每股收益（基本，年初累计）`, kind: 'perShare' },
  { id: 'bps', label: () => t`BPS`, title: () => t`每股净资产`, kind: 'perShare' },
  { id: 'roe', label: () => t`ROE`, title: () => t`净资产收益率（加权，年初累计，不年化）`, kind: 'ratio' },
  { id: 'grossMargin', label: () => t`毛利率`, title: () => t`（营业收入 − 营业成本）÷ 营业收入`, kind: 'ratio' },
  { id: 'netMargin', label: () => t`净利率`, title: () => t`净利润 ÷ 营业收入`, kind: 'ratio' },
  {
    id: 'revenueYoy',
    label: () => t`营收同比`,
    title: () => t`营业总收入同比（累计对累计）`,
    kind: 'ratio',
    toned: true,
  },
  {
    id: 'netIncomeParentYoy',
    label: () => t`净利同比`,
    title: () => t`归母净利润同比（累计对累计）`,
    kind: 'ratio',
    toned: true,
  },
  { id: 'debtRatio', label: () => t`负债率`, title: () => t`资产负债率：总负债 ÷ 总资产`, kind: 'ratio' },
  { id: 'cashToProfit', label: () => t`净现比`, title: () => t`经营活动现金流净额 ÷ 净利润`, kind: 'times' },
]

/** 报告期对比里的一行：报表科目，或一个核心指标（比率）。 */
export type CompareLine =
  | { type: 'field'; line: Line }
  | { type: 'metric'; id: 'grossMargin' | 'netMargin' | 'roe' | 'debtRatio'; label: () => string }

/** 对比挑的科目：收入、利润、现金流、规模各一两项，再加四个比率（TSP 核心指标页的前几项）。 */
export const COMPARE_LINES: readonly CompareLine[] = [
  { type: 'field', line: STATEMENTS.income[0] },
  { type: 'field', line: STATEMENTS.income[10] },
  { type: 'field', line: STATEMENTS.income[11] },
  { type: 'field', line: STATEMENTS.cashFlow[0] },
  { type: 'field', line: STATEMENTS.balance[0] },
  { type: 'field', line: STATEMENTS.balance[5] },
  { type: 'field', line: STATEMENTS.balance[7] },
  { type: 'field', line: STATEMENTS.income[12] },
  { type: 'metric', id: 'grossMargin', label: () => t`毛利率` },
  { type: 'metric', id: 'netMargin', label: () => t`净利率` },
  { type: 'metric', id: 'roe', label: () => t`净资产收益率` },
  { type: 'metric', id: 'debtRatio', label: () => t`资产负债率` },
]

/** 对比最多、最少几期：issue #2756 写定的两到八期（八期是两年的季报，一屏并排还读得过来）。 */
export const COMPARE_MIN = 2
export const COMPARE_MAX = 8

/** 默认对比哪几期：最新一期与去年同期（没有去年同期就是最新两期）。 */
export function defaultCompare(reports: readonly FinancialReport[]): string[] {
  const latest = reports[0]
  if (!latest) return []
  const lastYear = `${Number(latest.periodEnd.slice(0, 4)) - 1}${latest.periodEnd.slice(4)}`
  const base = reports.find((report) => report.periodEnd === lastYear) ?? reports[1]
  return base ? [latest.periodEnd, base.periodEnd] : [latest.periodEnd]
}

/** 对比一行在各期的值，与最新那期对最早那期的差额、变化率（变化率同同比的口径：基数 ≤ 0 不算；比率行的差额是百分点，不算变化率）。 */
export function compareRow(
  reports: readonly FinancialReport[],
  picked: readonly FinancialReport[],
  item: CompareLine,
): { values: (number | null)[]; diff: number | null; rate: Metric | null } {
  const values = picked.map((report) =>
    item.type === 'field' ? (report.values[item.line.field] ?? null) : coreMetrics(reports, report)[item.id].value,
  )
  const newest = values[0] ?? null
  const oldest = values.at(-1) ?? null
  const diff = picked.length < 2 || newest === null || oldest === null ? null : newest - oldest
  return { values, diff, rate: item.type === 'metric' || picked.length < 2 ? null : yoy(newest, oldest) }
}

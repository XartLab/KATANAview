// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { beijingDate } from '../cn-financials'
import { CN_FINANCIALS, type CnReportType } from '../wire/cn/financials'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的财务报表（cn.financials，#2756）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 六只模拟 A 股各一套确定性的报表（数是报告期的纯函数），只给到「现在」（服务的时钟，测试车道与回放拨的时间也走它）那天为止已经公告的版本：
// 公告当天就在表里（真实来源当晚就能取到），但按点时口径要到下一个交易日才看得见（cn-financials.ts 的 asOf），浏览器测试靠这一天区分「表里有」与「看得见」。
// 故意放进最坏情况（#2756 的 break-ui 要求）：
// - 605990 沪主板：从 2000 年一季报起，一百多期；2025 年报有一次更正公告（营收、净利都下调）；
// - 004998 深主板：缺 2024 年三季报（2024 年报的单季算不出）；
// - 309790 创业板：上游不给 ROE、每股净资产（界面按报表推算并标出），研发费用占比高、金额小（以万计）；
// - 689990 科创板：一直亏损（同比基数为负、经营现金流 / 净利润算不出），没有存货（null）；
// - 920999 北交所：新上市，只有一期（2026 中报）；
// - 004997 ST 主板：2024 年大亏、2025 年扭亏（2025 年同比基数为负），资产负债率超过 90%。

const PROVIDER = 'sim'

export const simCnFinancialsSpecs = (): DatasetSpec[] => [
  describeDataset(CN_FINANCIALS, {
    // 报表一季度才变一次；一小时重取一次足够，回放与拨时钟时界面按日子重取（不靠这个间隔）。
    refresh: { kind: 'interval', seconds: 3600 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnFinancials = (dataset: string): boolean => dataset === CN_FINANCIALS.id

/** 一家模拟公司的报表参数。金额是元。 */
type Company = {
  ref: string
  /** 最早一期的年份（从这年一季报起）。 */
  from: number
  /** 只给这几期（新上市的）；不写是从 from 起每期都有。 */
  only?: readonly string[]
  /** 缺的报告期。 */
  skip?: readonly string[]
  /** 2026 年全年营收（元）；别的年份按 growth 往前后推。 */
  revenue: number
  growth: number
  gross: number
  /** 单季净利率：按年、季给（可以是负的）。 */
  netRate: (year: number, quarter: number) => number
  rd: number
  debtRatio: number
  /** 2026 年末总资产（元）。 */
  assets: number
  shares: number
  /** 各类报告公告日在当月的第几天（一季报 4 月、中报 8 月、三季报 10 月、年报次年 3 月）。 */
  day: Record<CnReportType, number>
  /** 上游不给 ROE、每股净资产。 */
  noUpstreamRatios?: true
  noInventory?: true
  /** 更正公告：哪一期、哪天、营收与净利各乘多少。 */
  correction?: { periodEnd: string; announceDate: string; revenue: number; profit: number }
}

const SEASON = [0.22, 0.25, 0.24, 0.29] as const
const QUARTER_END = ['03-31', '06-30', '09-30', '12-31'] as const
const TYPES: readonly CnReportType[] = ['q1', 'h1', 'q3', 'annual']

const COMPANIES: readonly Company[] = [
  {
    ref: '605990.XSHG',
    from: 2000,
    revenue: 3.2e10,
    growth: 0.11,
    gross: 0.42,
    netRate: (year, quarter) => 0.14 + ((year * 3 + quarter) % 5) * 0.004,
    rd: 0.03,
    debtRatio: 0.38,
    assets: 6.5e10,
    shares: 2.4e9,
    day: { q1: 25, h1: 22, q3: 27, annual: 27 },
    correction: { periodEnd: '2025-12-31', announceDate: '2026-04-30', revenue: 0.988, profit: 0.96 },
  },
  {
    ref: '004998.XSHE',
    from: 2021,
    skip: ['2024-09-30'],
    revenue: 2.1e9,
    growth: 0.06,
    gross: 0.28,
    netRate: (year, quarter) => 0.06 + ((year + quarter) % 3) * 0.01,
    rd: 0.02,
    debtRatio: 0.52,
    assets: 3.8e9,
    shares: 6.1e8,
    day: { q1: 28, h1: 28, q3: 29, annual: 29 },
  },
  {
    ref: '309790.XSHE',
    from: 2021,
    revenue: 3.1e8,
    growth: 0.35,
    gross: 0.61,
    netRate: () => 0.12,
    rd: 0.18,
    debtRatio: 0.22,
    assets: 9.0e8,
    shares: 1.2e8,
    day: { q1: 20, h1: 18, q3: 24, annual: 21 },
    noUpstreamRatios: true,
  },
  {
    ref: '689990.XSHG',
    from: 2022,
    revenue: 1.6e8,
    growth: 0.45,
    gross: 0.55,
    netRate: (year) => (year >= 2026 ? -0.9 : -1.6),
    rd: 0.95,
    debtRatio: 0.31,
    assets: 2.4e9,
    shares: 4.0e8,
    day: { q1: 29, h1: 29, q3: 30, annual: 30 },
    noInventory: true,
  },
  {
    ref: '920999.BJSE',
    from: 2026,
    only: ['2026-06-30'],
    revenue: 4.6e8,
    growth: 0.18,
    gross: 0.33,
    netRate: () => 0.09,
    rd: 0.05,
    debtRatio: 0.41,
    assets: 6.0e8,
    shares: 9.0e7,
    day: { q1: 24, h1: 26, q3: 26, annual: 24 },
  },
  {
    ref: '004997.XSHE',
    from: 2022,
    revenue: 8.8e8,
    growth: -0.04,
    gross: 0.12,
    netRate: (year) => (year === 2024 ? -0.35 : year === 2023 ? 0.01 : 0.02),
    rd: 0.01,
    debtRatio: 0.93,
    assets: 2.2e9,
    shares: 1.1e9,
    day: { q1: 30, h1: 30, q3: 30, annual: 30 },
  },
]

const cents = (value: number) => Math.round(value * 100) / 100
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** 一家公司某年某季（1–4）的单季营收与净利。 */
function quarterFlows(company: Company, year: number, quarter: number) {
  // 各年的增速有一点确定性的起伏（±6 个百分点），同比不至于每期一样。
  const annual = company.revenue * (1 + company.growth) ** (year - 2026) * (1 + (((year * 5) % 7) - 3) / 50)
  // 每季一点确定性的起伏（±3%），不让四个季度的比例一模一样。
  const wiggle = 1 + (((year * 7 + quarter * 13) % 7) - 3) / 100
  const revenue = annual * SEASON[quarter - 1] * wiggle
  return { revenue, netIncome: revenue * company.netRate(year, quarter) }
}

/** 一期（某年第 quarter 季末）的报表：流量科目是年初累计。 */
function reportValues(company: Company, year: number, quarter: number): Record<string, number | null> {
  let revenue = 0
  let netIncome = 0
  for (let q = 1; q <= quarter; q += 1) {
    const flows = quarterFlows(company, year, q)
    revenue += flows.revenue
    netIncome += flows.netIncome
  }
  const operatingCost = revenue * (1 - company.gross)
  const totalProfit = netIncome > 0 ? netIncome / 0.85 : netIncome
  const incomeTax = totalProfit - netIncome
  const netIncomeParent = netIncome * 0.96
  // 资产按季线性长（增速取营收增速的六成），期末时点数。
  const t = year - 2026 + quarter / 4 - 1
  const totalAssets = company.assets * (1 + company.growth * 0.6) ** t
  const totalLiabilities = totalAssets * company.debtRatio
  const totalEquity = totalAssets - totalLiabilities
  const equityParent = totalEquity * 0.97
  const operatingCashFlow = netIncome * 1.08 + revenue * 0.02
  const investingCashFlow = -revenue * 0.09
  const financingCashFlow = -revenue * 0.025
  const eps = netIncomeParent / company.shares
  const upstream = !company.noUpstreamRatios
  return {
    revenue: cents(revenue),
    operatingCost: cents(operatingCost),
    sellingExpense: cents(revenue * 0.07),
    adminExpense: cents(revenue * 0.045),
    rdExpense: cents(revenue * company.rd),
    financeExpense: cents(revenue * 0.006),
    operatingProfit: cents(totalProfit * 0.985),
    totalProfit: cents(totalProfit),
    incomeTax: cents(incomeTax),
    netIncome: cents(netIncome),
    netIncomeParent: cents(netIncomeParent),
    netIncomeDeducted: cents(netIncomeParent * 0.97),
    totalAssets: cents(totalAssets),
    currentAssets: cents(totalAssets * 0.58),
    cash: cents(totalAssets * 0.21),
    receivables: cents(totalAssets * 0.09),
    inventory: company.noInventory ? null : cents(totalAssets * 0.13),
    totalLiabilities: cents(totalLiabilities),
    currentLiabilities: cents(totalLiabilities * 0.78),
    equityParent: cents(equityParent),
    totalEquity: cents(totalEquity),
    operatingCashFlow: cents(operatingCashFlow),
    investingCashFlow: cents(investingCashFlow),
    financingCashFlow: cents(financingCashFlow),
    capex: cents(revenue * 0.07),
    netCashChange: cents(operatingCashFlow + investingCashFlow + financingCashFlow),
    totalShares: company.shares,
    floatShares: Math.round(company.shares * 0.82),
    eps: Math.round(eps * 10_000) / 10_000,
    bps: upstream ? Math.round((equityParent / company.shares) * 10_000) / 10_000 : null,
    // 上游的加权 ROE 用期初、期末权益的平均近似（模拟，不是加权的真算法），两位小数，单位 %。
    roe: upstream ? Math.round((netIncomeParent / (equityParent * 0.985)) * 10_000) / 100 : null,
  }
}

const pad = (day: number) => String(day).padStart(2, '0')

/** 一期的首次公告日：一季报 4 月、中报 8 月、三季报 10 月、年报次年 3 月，日子按公司。 */
function announceOf(company: Company, year: number, type: CnReportType): string {
  const day = pad(company.day[type])
  return type === 'q1'
    ? `${year}-04-${day}`
    : type === 'h1'
      ? `${year}-08-${day}`
      : type === 'q3'
        ? `${year}-10-${day}`
        : `${year + 1}-03-${day}`
}

/** 一家公司到 today（北京时间的日子，含当天）为止已经公告的全部版本，按报告期从新到旧、同期按公告日从早到晚。 */
export function simFinancialRows(ref: string, today: string): DatasetRow[] {
  const company = COMPANIES.find((item) => item.ref === ref)
  if (!company) return []
  const rows: DatasetRow[] = []
  const lastYear = Number(today.slice(0, 4))
  for (let year = lastYear; year >= company.from; year -= 1)
    for (let quarter = 4; quarter >= 1; quarter -= 1) {
      const periodEnd = `${year}-${QUARTER_END[quarter - 1]}`
      if (company.only && !company.only.includes(periodEnd)) continue
      if (company.skip?.includes(periodEnd)) continue
      const reportType = TYPES[quarter - 1]
      const announceDate = announceOf(company, year, reportType)
      if (announceDate > today) continue
      const values = reportValues(company, year, quarter)
      const base = { symbol: ref, periodEnd: utc(periodEnd), reportType }
      rows.push({ ...base, announceDate: utc(announceDate), revised: false, ...values })
      const fix = company.correction
      if (fix && fix.periodEnd === periodEnd && fix.announceDate <= today) {
        const scaled = (name: string, by: number) => cents((values[name] as number) * by)
        rows.push({
          ...base,
          announceDate: utc(fix.announceDate),
          revised: true,
          ...values,
          revenue: scaled('revenue', fix.revenue),
          operatingCost: scaled('operatingCost', fix.revenue),
          netIncome: scaled('netIncome', fix.profit),
          netIncomeParent: scaled('netIncomeParent', fix.profit),
          netIncomeDeducted: scaled('netIncomeDeducted', fix.profit),
          eps: Math.round((values.eps as number) * fix.profit * 10_000) / 10_000,
          roe: Math.round((values.roe as number) * fix.profit * 100) / 100,
        })
      }
    }
  return rows
}

/** 取模拟财务报表；参数不对抛 invalid_request，品种不是模拟 A 股的股票抛 not_found。 */
export async function querySimCnFinancials(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (!isSimCnFinancials(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_FINANCIALS.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const { symbol } = parsed.data
  const stock = SIM_INSTRUMENTS.find((item) => item.ref === symbol && item.quote === 'CNY' && item.board)
  if (!stock || !COMPANIES.some((item) => item.ref === symbol))
    throw new WireError('not_found', `模拟行情里没有 ${symbol} 的财务报表`)
  const now = clock.now()
  const rows = simFinancialRows(symbol, beijingDate(now))
  return {
    dataset,
    asOf: now,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  }
}

/** 测试用：模拟公司的编号（只读）。 */
export const SIM_FINANCIAL_SYMBOLS: readonly string[] = COMPANIES.map((company) => company.ref)

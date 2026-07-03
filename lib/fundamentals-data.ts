// 基本面数据模拟：财务报表 / 基本面指标 / 股东结构 / 股息 / 市场情绪 / 财经日历
// 全部使用 mulberry32(hashSeed(...)) 确定性随机数生成，同一 symbol 恒定产出同一份数据。
import { hashSeed, mulberry32, INITIAL_QUOTES, type Quote } from './market-data'

/* ---------- 公共工具 ---------- */

function scaleFromQuote(symbol: string): number {
  // 用该 symbol 在自选股列表中的价格作为规模基准；查不到则退回默认中位价
  const q = INITIAL_QUOTES.find((x) => x.symbol === symbol)
  return q?.price ?? 120
}

const FISCAL_YEARS = [2021, 2022, 2023, 2024, 2025]
const FISCAL_QUARTERS = ['25Q1', '25Q2', '25Q3', '25Q4', '26Q1', '26Q2']

/* ================= 1. 财务报表 financials.tsx ================= */

export type IncomeStatementRow = {
  metric: string
  values: number[] // 亿元，对应 FISCAL_YEARS
}

export type BalanceSheetRow = {
  metric: string
  values: number[]
}

export type CashFlowRow = {
  metric: string
  values: number[]
}

export type QuarterlyFinancial = {
  quarter: string
  revenue: number // 亿元
  netIncome: number // 亿元
  eps: number // 元/股
  yoy: number // 营收同比 %
}

export type FinancialsData = {
  years: number[]
  income: IncomeStatementRow[]
  balance: BalanceSheetRow[]
  cashflow: CashFlowRow[]
  quarterly: QuarterlyFinancial[]
}

export function generateFinancials(symbol: string): FinancialsData {
  const rand = mulberry32(hashSeed(symbol + 'financials'))
  const scale = scaleFromQuote(symbol)
  const baseRevenue = 40 + scale * (2 + rand() * 3) // 亿元量级

  let revenue = baseRevenue
  const revenueSeries: number[] = []
  const netIncomeSeries: number[] = []
  const grossProfitSeries: number[] = []
  const opExpenseSeries: number[] = []
  for (let i = 0; i < FISCAL_YEARS.length; i++) {
    const growth = 0.04 + rand() * 0.22 - 0.05
    revenue = i === 0 ? revenue : revenue * (1 + growth)
    const grossMargin = 0.25 + rand() * 0.35
    const netMargin = 0.06 + rand() * 0.18
    const gross = revenue * grossMargin
    const net = revenue * netMargin
    revenueSeries.push(+revenue.toFixed(2))
    grossProfitSeries.push(+gross.toFixed(2))
    netIncomeSeries.push(+net.toFixed(2))
    opExpenseSeries.push(+(gross - net * 1.15).toFixed(2))
  }

  const income: IncomeStatementRow[] = [
    { metric: '营业收入', values: revenueSeries },
    { metric: '毛利润', values: grossProfitSeries },
    { metric: '营业费用', values: opExpenseSeries.map((v) => Math.max(v, 0.1)) },
    { metric: '净利润', values: netIncomeSeries },
    {
      metric: '每股收益(元)',
      values: netIncomeSeries.map((v) => +((v * 1e8) / (2.5e9 + rand() * 5e8)).toFixed(3)),
    },
  ]

  const totalAssetsSeries: number[] = []
  const totalLiabSeries: number[] = []
  const equitySeries: number[] = []
  let totalAssets = baseRevenue * (2.2 + rand() * 1.5)
  for (let i = 0; i < FISCAL_YEARS.length; i++) {
    totalAssets = i === 0 ? totalAssets : totalAssets * (1 + 0.03 + rand() * 0.15)
    const liabRatio = 0.2 + rand() * 0.45
    const liab = totalAssets * liabRatio
    totalAssetsSeries.push(+totalAssets.toFixed(2))
    totalLiabSeries.push(+liab.toFixed(2))
    equitySeries.push(+(totalAssets - liab).toFixed(2))
  }

  const balance: BalanceSheetRow[] = [
    { metric: '总资产', values: totalAssetsSeries },
    { metric: '总负债', values: totalLiabSeries },
    { metric: '股东权益', values: equitySeries },
    {
      metric: '货币资金',
      values: totalAssetsSeries.map((v) => +(v * (0.08 + rand() * 0.12)).toFixed(2)),
    },
  ]

  const ocfSeries: number[] = []
  const icfSeries: number[] = []
  const fcfSeries: number[] = []
  for (let i = 0; i < FISCAL_YEARS.length; i++) {
    const ocf = netIncomeSeries[i] * (0.9 + rand() * 0.5)
    const icf = -netIncomeSeries[i] * (0.2 + rand() * 0.4)
    const fcf = -netIncomeSeries[i] * (0.05 + rand() * 0.3) * (rand() > 0.5 ? 1 : -1)
    ocfSeries.push(+ocf.toFixed(2))
    icfSeries.push(+icf.toFixed(2))
    fcfSeries.push(+fcf.toFixed(2))
  }

  const cashflow: CashFlowRow[] = [
    { metric: '经营活动现金流', values: ocfSeries },
    { metric: '投资活动现金流', values: icfSeries },
    { metric: '筹资活动现金流', values: fcfSeries },
    {
      metric: '自由现金流',
      values: ocfSeries.map((v, i) => +(v + icfSeries[i]).toFixed(2)),
    },
  ]

  const quarterly: QuarterlyFinancial[] = FISCAL_QUARTERS.map((q) => {
    const base = revenueSeries[revenueSeries.length - 1] / 4
    const rev = base * (0.85 + rand() * 0.4)
    const net = rev * (0.08 + rand() * 0.16)
    return {
      quarter: q,
      revenue: +rev.toFixed(2),
      netIncome: +net.toFixed(2),
      eps: +((net * 1e8) / (2.5e9 + rand() * 5e8)).toFixed(3),
      yoy: +((rand() - 0.35) * 40).toFixed(1),
    }
  })

  return { years: FISCAL_YEARS, income, balance, cashflow, quarterly }
}

/* ================= 2. 基本面指标 fundamental-metrics.tsx ================= */

export type FundamentalRatios = {
  pe: number
  pb: number
  roe: number // %
  roa: number // %
  grossMargin: number // %
  netMargin: number // %
  debtRatio: number // %
  currentRatio: number
  quickRatio: number
  dividendYield: number // %
  revenueCagr3y: number // %
  profitCagr3y: number // %
}

export type CompositeScore = {
  label: string
  score: number // 0-100
}

export type FundamentalMetricsData = {
  ratios: FundamentalRatios
  scores: CompositeScore[]
  overallScore: number
}

export function generateFundamentalMetrics(symbol: string): FundamentalMetricsData {
  const rand = mulberry32(hashSeed(symbol + 'fundmetrics'))

  const ratios: FundamentalRatios = {
    pe: +(5 + rand() * 55).toFixed(1),
    pb: +(0.6 + rand() * 8).toFixed(2),
    roe: +(3 + rand() * 22).toFixed(1),
    roa: +(1 + rand() * 12).toFixed(1),
    grossMargin: +(15 + rand() * 55).toFixed(1),
    netMargin: +(3 + rand() * 30).toFixed(1),
    debtRatio: +(20 + rand() * 50).toFixed(1),
    currentRatio: +(0.8 + rand() * 2.2).toFixed(2),
    quickRatio: +(0.5 + rand() * 1.8).toFixed(2),
    dividendYield: +(rand() * 5).toFixed(2),
    revenueCagr3y: +((rand() - 0.15) * 35).toFixed(1),
    profitCagr3y: +((rand() - 0.2) * 45).toFixed(1),
  }

  const scores: CompositeScore[] = [
    { label: '盈利能力', score: Math.round(30 + rand() * 70) },
    { label: '成长性', score: Math.round(20 + rand() * 80) },
    { label: '安全性', score: Math.round(25 + rand() * 75) },
    { label: '估值', score: Math.round(15 + rand() * 85) },
    { label: '现金流质量', score: Math.round(30 + rand() * 70) },
  ]
  const overallScore = Math.round(scores.reduce((a, s) => a + s.score, 0) / scores.length)

  return { ratios, scores, overallScore }
}

/* ================= 3. 股东结构 shareholding.tsx ================= */

export type HolderBreakdown = {
  name: string
  pct: number
}

export type ShareholdingTrendPoint = {
  period: string
  institution: number
  majorHolder: number
  northbound: number
  retail: number
}

export type TopHolder = {
  name: string
  pct: number
  shares: number // 万股
  changePct: number // 环比变动 pp
}

export type ShareholdingData = {
  breakdown: HolderBreakdown[]
  trend: ShareholdingTrendPoint[]
  topHolders: TopHolder[]
}

export function generateShareholding(symbol: string): ShareholdingData {
  const rand = mulberry32(hashSeed(symbol + 'shareholding'))

  // 归一化到 100%，避免各类占比之和溢出
  const rawInstitution = 20 + rand() * 35
  const rawMajor = 15 + rand() * 30
  const rawNorth = 2 + rand() * 12
  const rawRetail = Math.max(8, 100 - rawInstitution - rawMajor - rawNorth)
  const total = rawInstitution + rawMajor + rawNorth + rawRetail
  const institution = +((rawInstitution / total) * 100).toFixed(1)
  const majorHolder = +((rawMajor / total) * 100).toFixed(1)
  const northbound = +((rawNorth / total) * 100).toFixed(1)
  const retail = +(100 - institution - majorHolder - northbound).toFixed(1)

  const breakdown: HolderBreakdown[] = [
    { name: '机构投资者', pct: institution },
    { name: '大股东', pct: majorHolder },
    { name: '北向资金', pct: northbound },
    { name: '散户', pct: retail },
  ]

  const trend: ShareholdingTrendPoint[] = FISCAL_QUARTERS.map((q) => {
    const drift = (rand() - 0.5) * 3
    return {
      period: q,
      institution: +Math.max(5, institution + drift).toFixed(1),
      majorHolder: +Math.max(5, majorHolder + drift * 0.4).toFixed(1),
      northbound: +Math.max(0.5, northbound + (rand() - 0.5) * 2).toFixed(1),
      retail: +Math.max(5, retail - drift * 0.6).toFixed(1),
    }
  })

  const holderNames = ['香港中央结算', '社保基金一零三组合', '中央汇金资产管理', '易方达基金-核心精选', '高毅资产-晓峰远航', '全国社保基金理事会']
  const topHolders: TopHolder[] = holderNames
    .map((name) => ({
      name,
      pct: +(1 + rand() * 8).toFixed(2),
      shares: Math.round(500 + rand() * 12000),
      changePct: +((rand() - 0.5) * 2).toFixed(2),
    }))
    .sort((a, b) => b.pct - a.pct)

  return { breakdown, trend, topHolders }
}

/* ================= 4. 股息 dividends.tsx ================= */

export type DividendRecord = {
  year: number
  perShare: number // 元/股
  yieldPct: number // %
  payoutRatio: number // %
}

export type DividendsData = {
  history: DividendRecord[]
  totalPaidPerShare5y: number
  avgYield5y: number
}

export function generateDividends(symbol: string): DividendsData {
  const rand = mulberry32(hashSeed(symbol + 'dividends'))
  const price = scaleFromQuote(symbol)

  const history: DividendRecord[] = FISCAL_YEARS.map((year) => {
    const perShare = +(0.1 + rand() * price * 0.03).toFixed(3)
    const yieldPct = +((perShare / price) * 100).toFixed(2)
    const payoutRatio = +(15 + rand() * 55).toFixed(1)
    return { year, perShare, yieldPct, payoutRatio }
  })

  const totalPaidPerShare5y = +history.reduce((a, r) => a + r.perShare, 0).toFixed(2)
  const avgYield5y = +(history.reduce((a, r) => a + r.yieldPct, 0) / history.length).toFixed(2)

  return { history, totalPaidPerShare5y, avgYield5y }
}

/* ================= 5. 市场情绪 sentiment.tsx ================= */

export type SentimentTrendPoint = {
  date: string
  score: number // -1..1
}

export type SourceSentiment = {
  source: string
  label: '看多' | '看空' | '中性'
  score: number // -1..1
}

export type SentimentData = {
  trend: SentimentTrendPoint[]
  currentScore: number // -1..1
  sources: SourceSentiment[]
}

function labelFromScore(score: number): '看多' | '看空' | '中性' {
  if (score > 0.15) return '看多'
  if (score < -0.15) return '看空'
  return '中性'
}

export function generateSentiment(symbol: string): SentimentData {
  const rand = mulberry32(hashSeed(symbol + 'sentiment'))

  let score = (rand() - 0.5) * 1.2
  const trend: SentimentTrendPoint[] = []
  const days = 20
  for (let i = 0; i < days; i++) {
    score = Math.max(-1, Math.min(1, score + (rand() - 0.5) * 0.35))
    trend.push({ date: `D${i - days + 1}`, score: +score.toFixed(2) })
  }
  const currentScore = trend[trend.length - 1].score

  const sourceNames = ['新闻', '社交媒体', '机构研报', '散户论坛']
  const sources: SourceSentiment[] = sourceNames.map((source) => {
    const s = Math.max(-1, Math.min(1, currentScore + (rand() - 0.5) * 0.6))
    return { source, label: labelFromScore(s), score: +s.toFixed(2) }
  })

  return { trend, currentScore, sources }
}

/* ================= 6. 财经日历 event-calendar.tsx（市场级，无需 symbol） ================= */

export type EventCategory = '财报' | '除息' | '宏观数据' | '央行'
export type EventImportance = 'high' | 'medium' | 'low'

export type CalendarEvent = {
  id: string
  date: string // YYYY-MM-DD
  time: string // HH:MM
  category: EventCategory
  importance: EventImportance
  title: string
  related: string // 相关标的/机构
}

const REFERENCE_TODAY = '2026-07-03'

const EVENT_TEMPLATES: { category: EventCategory; title: string; related: string; importance: EventImportance }[] = [
  { category: '财报', title: '发布 2026 年二季度业绩', related: 'AAPL', importance: 'high' },
  { category: '财报', title: '发布 2026 年二季度业绩', related: 'NVDA', importance: 'high' },
  { category: '财报', title: '发布 2026 年中期报告', related: '600519.SS', importance: 'medium' },
  { category: '除息', title: '除息除权日', related: '300750.SZ', importance: 'medium' },
  { category: '除息', title: '股息发放日', related: 'JPM', importance: 'low' },
  { category: '宏观数据', title: '美国非农就业数据公布', related: '美国劳工部', importance: 'high' },
  { category: '宏观数据', title: '中国 CPI / PPI 数据公布', related: '国家统计局', importance: 'high' },
  { category: '宏观数据', title: '欧元区 PMI 初值', related: '欧盟统计局', importance: 'medium' },
  { category: '央行', title: '美联储 FOMC 利率决议', related: '美联储', importance: 'high' },
  { category: '央行', title: '央行 MLF 操作', related: '中国人民银行', importance: 'medium' },
  { category: '央行', title: '欧洲央行利率决议', related: '欧洲央行', importance: 'high' },
  { category: '财报', title: '发布 2026 年二季度业绩', related: 'TSLA', importance: 'medium' },
  { category: '宏观数据', title: '美国零售销售数据', related: '美国商务部', importance: 'low' },
  { category: '除息', title: '除息除权日', related: '0700.HK', importance: 'low' },
]

export function generateEventCalendar(daysAhead = 21): CalendarEvent[] {
  const rand = mulberry32(hashSeed('event-calendar' + REFERENCE_TODAY))
  const baseTime = Date.parse(REFERENCE_TODAY + 'T00:00:00Z')
  const dayMs = 24 * 3600 * 1000

  const events: CalendarEvent[] = EVENT_TEMPLATES.map((tpl, i) => {
    const offset = 1 + Math.floor(rand() * daysAhead)
    const d = new Date(baseTime + offset * dayMs)
    const dateStr = d.toISOString().slice(0, 10)
    const hh = String(8 + Math.floor(rand() * 12)).padStart(2, '0')
    const mm = rand() > 0.5 ? '30' : '00'
    return {
      id: `evt-${i}`,
      date: dateStr,
      time: `${hh}:${mm}`,
      category: tpl.category,
      importance: tpl.importance,
      title: tpl.title,
      related: tpl.related,
    }
  }).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))

  return events
}

export type { Quote }

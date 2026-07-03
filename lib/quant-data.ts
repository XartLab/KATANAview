// 量化/衍生品/宏观扩展面板的模拟数据（板块轮动、期权分析、组合分析、相关性、压力测试、情报时间线、外汇监控）
// 全部确定性生成：mulberry32(hashSeed(...))，禁止 Math.random / Date.now 参与渲染值
import { hashSeed, mulberry32, type Quote } from './market-data'
import { INITIAL_POSITIONS } from './terminal-data'

/* =========================================================================
 * 1) 板块轮动 RRG (Relative Rotation Graph)
 * ========================================================================= */

export type RrgQuadrant = 'leading' | 'weakening' | 'lagging' | 'improving'

export type RrgPoint = { x: number; y: number }

export type RrgSector = {
  symbol: string
  name: string
  trail: RrgPoint[] // 5 个历史点，最后一个为当前
  quadrant: RrgQuadrant
}

const SECTOR_DEFS: [string, string][] = [
  ['XLK', '科技'],
  ['XLF', '金融'],
  ['XLE', '能源'],
  ['XLV', '医疗'],
  ['XLY', '可选消费'],
  ['XLP', '必需消费'],
  ['XLI', '工业'],
  ['XLU', '公用事业'],
  ['XLB', '原材料'],
  ['XLRE', '房地产'],
]

function classifyQuadrant(x: number, y: number): RrgQuadrant {
  if (x >= 100 && y >= 100) return 'leading'
  if (x >= 100 && y < 100) return 'weakening'
  if (x < 100 && y < 100) return 'lagging'
  return 'improving'
}

export const RRG_QUADRANT_LABEL: Record<RrgQuadrant, string> = {
  leading: '领涨',
  weakening: '走弱',
  lagging: '落后',
  improving: '改善',
}

export function generateSectorRotation(): RrgSector[] {
  return SECTOR_DEFS.map(([symbol, name]) => {
    const rand = mulberry32(hashSeed(symbol + 'rrg'))
    // 随机游走生成 5 点轨迹，中心 100/100，半径 ~2-12
    const points: RrgPoint[] = []
    let x = 100 + (rand() - 0.5) * 16
    let y = 100 + (rand() - 0.5) * 16
    for (let i = 0; i < 5; i++) {
      x += (rand() - 0.5) * 6
      y += (rand() - 0.5) * 6
      points.push({ x: +x.toFixed(2), y: +y.toFixed(2) })
    }
    const last = points[points.length - 1]
    return {
      symbol,
      name,
      trail: points,
      quadrant: classifyQuadrant(last.x, last.y),
    }
  })
}

/* =========================================================================
 * 2) 期权分析：希腊值 / IV 微笑 / 持仓量 / 期限结构
 * ========================================================================= */

export type GreekRow = {
  strike: number
  delta: number
  gamma: number
  theta: number
  vega: number
  rho: number
}

export type IvSmilePoint = {
  strike: number
  callIv: number
  putIv: number
}

export type OiPoint = {
  strike: number
  callOi: number
  putOi: number
}

export type TermStructurePoint = {
  expiry: string
  price: number
  basisPct: number
}

function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989423 * Math.exp((-x * x) / 2)
  let p =
    d *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  if (x > 0) p = 1 - p
  return p
}

function strikeLadder(spot: number): number[] {
  const step = spot >= 1000 ? 20 : spot >= 200 ? 5 : spot >= 50 ? 2.5 : 1
  const atm = Math.round(spot / step) * step
  const strikes: number[] = []
  for (let i = -6; i <= 6; i++) {
    const strike = +(atm + i * step).toFixed(2)
    if (strike > 0) strikes.push(strike)
  }
  return strikes
}

export function generateGreeks(symbol: string, spot: number): GreekRow[] {
  const rand = mulberry32(hashSeed(symbol + 'greeks'))
  const t = 21 / 365
  const r = 0.04
  return strikeLadder(spot).map((strike) => {
    const moneyness = Math.log(spot / strike)
    const iv = 0.22 + Math.abs(moneyness) * 1.4 + rand() * 0.02
    const d1 = (moneyness + (r + (iv * iv) / 2) * t) / (iv * Math.sqrt(t))
    const d2 = d1 - iv * Math.sqrt(t)
    const delta = normCdf(d1)
    const gamma = (0.3989423 * Math.exp((-d1 * d1) / 2)) / (spot * iv * Math.sqrt(t))
    const vega = (spot * 0.3989423 * Math.exp((-d1 * d1) / 2) * Math.sqrt(t)) / 100
    const theta =
      (-(spot * 0.3989423 * Math.exp((-d1 * d1) / 2) * iv) / (2 * Math.sqrt(t)) -
        r * strike * Math.exp(-r * t) * normCdf(d2)) /
      365
    const rho = (strike * t * Math.exp(-r * t) * normCdf(d2)) / 100
    return {
      strike,
      delta: +delta.toFixed(4),
      gamma: +gamma.toFixed(4),
      theta: +theta.toFixed(4),
      vega: +vega.toFixed(4),
      rho: +rho.toFixed(4),
    }
  })
}

export function generateIvSmile(symbol: string, spot: number): IvSmilePoint[] {
  const rand = mulberry32(hashSeed(symbol + 'ivsmile'))
  const strikes = strikeLadder(spot)
  const atm = strikes[Math.floor(strikes.length / 2)]
  return strikes.map((strike) => {
    // 凸性微笑：越远离 ATM，IV 越高
    const dist = Math.abs(strike - atm) / atm
    const base = 0.2 + dist * dist * 8 + rand() * 0.015
    return {
      strike,
      callIv: +((base + rand() * 0.01) * 100).toFixed(2),
      putIv: +((base + 0.012 + rand() * 0.01) * 100).toFixed(2),
    }
  })
}

export function generateOiProfile(symbol: string, spot: number): OiPoint[] {
  const rand = mulberry32(hashSeed(symbol + 'oi'))
  const strikes = strikeLadder(spot)
  const atm = strikes[Math.floor(strikes.length / 2)]
  return strikes.map((strike) => {
    const dist = Math.abs(strike - atm) / (atm * 0.06 + 1e-6)
    const decay = Math.exp(-dist * dist * 0.35)
    return {
      strike,
      callOi: Math.floor((9000 + rand() * 3000) * decay + 200),
      putOi: Math.floor((8600 + rand() * 3000) * decay + 200),
    }
  })
}

const TERM_EXPIRIES = ['1周', '2周', '1月', '2月', '3月', '6月']

export function generateTermStructure(symbol: string, spot: number): TermStructurePoint[] {
  const rand = mulberry32(hashSeed(symbol + 'term'))
  let carry = 0
  return TERM_EXPIRIES.map((expiry, i) => {
    carry += 0.0016 * (i + 1) + (rand() - 0.45) * 0.003
    const price = spot * (1 + carry)
    return {
      expiry,
      price: +price.toFixed(2),
      basisPct: +(carry * 100).toFixed(2),
    }
  })
}

/* =========================================================================
 * 3) 组合分析：配置 / 风险 / 对比基准 / 归因
 * ========================================================================= */

export type AllocationSlice = {
  sector: string
  value: number
  pct: number
  pnlPct: number
}

const POSITION_SECTOR: Record<string, string> = {
  AAPL: '科技',
  NVDA: '科技',
  TSLA: '可选消费',
  BTC: '加密',
  '0700.HK': '通信',
}

export function generatePortfolioAllocation(): AllocationSlice[] {
  const rand = mulberry32(hashSeed('portfolio-alloc'))
  const bySector = new Map<string, number>()
  for (const p of INITIAL_POSITIONS) {
    const sector = POSITION_SECTOR[p.symbol] ?? '其他'
    const value = p.qty * p.avgCost
    bySector.set(sector, (bySector.get(sector) ?? 0) + value)
  }
  const total = [...bySector.values()].reduce((a, b) => a + b, 0)
  return [...bySector.entries()].map(([sector, value]) => ({
    sector,
    value: +value.toFixed(0),
    pct: +((value / total) * 100).toFixed(1),
    pnlPct: +((rand() - 0.4) * 22).toFixed(2),
  }))
}

export type RiskMetrics = {
  sharpe: number
  sortino: number
  maxDrawdownPct: number
  beta: number
  alphaPct: number
  var95Pct: number
  volatilityPct: number
}

export function generateRiskMetrics(): RiskMetrics {
  const rand = mulberry32(hashSeed('portfolio-risk'))
  return {
    sharpe: +(0.6 + rand() * 1.8).toFixed(2),
    sortino: +(0.8 + rand() * 2.2).toFixed(2),
    maxDrawdownPct: +(-(4 + rand() * 22)).toFixed(2),
    beta: +(0.6 + rand() * 0.8).toFixed(2),
    alphaPct: +((rand() - 0.35) * 8).toFixed(2),
    var95Pct: +(-(2 + rand() * 6)).toFixed(2),
    volatilityPct: +(10 + rand() * 18).toFixed(2),
  }
}

export type BenchmarkPoint = { t: number; portfolio: number; benchmark: number }

export function generateBenchmarkOverlay(): BenchmarkPoint[] {
  const rand = mulberry32(hashSeed('portfolio-benchmark'))
  const points: BenchmarkPoint[] = []
  let port = 1
  let bench = 1
  const n = 60
  for (let i = 0; i < n; i++) {
    port *= 1 + (rand() - 0.47) * 0.018
    bench *= 1 + (rand() - 0.49) * 0.014
    points.push({
      t: i,
      portfolio: +((port - 1) * 100).toFixed(2),
      benchmark: +((bench - 1) * 100).toFixed(2),
    })
  }
  return points
}

export type AttributionRow = {
  sector: string
  allocation: number
  selection: number
  interaction: number
  total: number
}

export function generateAttribution(): AttributionRow[] {
  const rand = mulberry32(hashSeed('portfolio-attribution'))
  const sectors = ['科技', '金融', '可选消费', '通信', '加密', '其他']
  return sectors.map((sector) => {
    const allocation = +((rand() - 0.5) * 1.4).toFixed(2)
    const selection = +((rand() - 0.45) * 1.8).toFixed(2)
    const interaction = +((rand() - 0.5) * 0.5).toFixed(2)
    return {
      sector,
      allocation,
      selection,
      interaction,
      total: +(allocation + selection + interaction).toFixed(2),
    }
  })
}

/* =========================================================================
 * 4) 相关性矩阵
 * ========================================================================= */

export function generateCorrelationMatrix(symbols: string[]): number[][] {
  // 先生成上三角随机相关系数，再对称补全，对角线固定为 1
  const n = symbols.length
  const matrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(0))
  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1
    for (let j = i + 1; j < n; j++) {
      const rand = mulberry32(hashSeed(symbols[i] + '|' + symbols[j] + 'corr'))
      const v = +((rand() - 0.5) * 1.7).toFixed(2)
      const clamped = Math.max(-0.95, Math.min(0.95, v))
      matrix[i][j] = clamped
      matrix[j][i] = clamped
    }
  }
  return matrix
}

/* =========================================================================
 * 5) 压力测试
 * ========================================================================= */

export type StressScenario = {
  id: string
  name: string
  description: string
  severity: 'medium' | 'high' | 'extreme'
  shocks: { equity: number; rates: number; credit: number; commodity: number }
}

export const STRESS_SCENARIOS: StressScenario[] = [
  {
    id: 'gfc2008',
    name: '2008 金融危机',
    description: '全球信贷紧缩，股市暴跌，信用利差急剧扩大',
    severity: 'extreme',
    shocks: { equity: -0.42, rates: -0.015, credit: 0.045, commodity: -0.3 },
  },
  {
    id: 'covid2020',
    name: '2020 新冠疫情',
    description: '流动性冲击叠加需求骤降，随后货币宽松驱动反弹',
    severity: 'extreme',
    shocks: { equity: -0.34, rates: -0.02, credit: 0.03, commodity: -0.55 },
  },
  {
    id: 'rate200bp',
    name: '利率 +200bp',
    description: '央行超预期加息，成长股估值承压，债券收益率飙升',
    severity: 'high',
    shocks: { equity: -0.12, rates: 0.02, credit: 0.012, commodity: -0.05 },
  },
  {
    id: 'oilshock',
    name: '原油冲击',
    description: '地缘冲突引发供给中断，能源价格飙升传导至通胀预期',
    severity: 'medium',
    shocks: { equity: -0.08, rates: 0.006, credit: 0.008, commodity: 0.6 },
  },
]

export type StressHoldingImpact = {
  symbol: string
  name: string
  currentValue: number
  impactPct: number
  impactValue: number
}

export type StressResult = {
  scenario: StressScenario
  totalImpactPct: number
  totalImpactValue: number
  holdings: StressHoldingImpact[]
}

const HOLDING_BETA: Record<string, number> = {
  AAPL: 1.05,
  NVDA: 1.7,
  TSLA: 1.9,
  BTC: 2.4,
  '0700.HK': 1.15,
}

export function generateStressImpact(scenarioId: string): StressResult {
  const scenario = STRESS_SCENARIOS.find((s) => s.id === scenarioId) ?? STRESS_SCENARIOS[0]
  const rand = mulberry32(hashSeed(scenario.id + 'impact'))
  const holdings: StressHoldingImpact[] = INITIAL_POSITIONS.map((p) => {
    const beta = HOLDING_BETA[p.symbol] ?? 1
    const currentValue = p.qty * p.avgCost
    const noise = (rand() - 0.5) * 0.05
    const impactPct = +((scenario.shocks.equity * beta + noise) * 100).toFixed(2)
    const impactValue = +((impactPct / 100) * currentValue).toFixed(0)
    return { symbol: p.symbol, name: p.name, currentValue: +currentValue.toFixed(0), impactPct, impactValue }
  })
  const totalImpactValue = holdings.reduce((a, h) => a + h.impactValue, 0)
  const totalCurrent = holdings.reduce((a, h) => a + h.currentValue, 0)
  return {
    scenario,
    totalImpactPct: +((totalImpactValue / totalCurrent) * 100).toFixed(2),
    totalImpactValue: +totalImpactValue.toFixed(0),
    holdings: holdings.sort((a, b) => a.impactPct - b.impactPct),
  }
}

/* =========================================================================
 * 6) 情报时间线
 * ========================================================================= */

export type IntelEventType = 'ai' | 'anomaly' | 'announcement' | 'rating'

export type IntelEvent = {
  id: string
  type: IntelEventType
  title: string
  symbol?: string
  time: string
  impact: 'positive' | 'negative' | 'neutral'
}

export const INTEL_TYPE_LABEL: Record<IntelEventType, string> = {
  ai: 'AI 事件',
  anomaly: '异动',
  announcement: '公告',
  rating: '评级',
}

export const INTEL_TYPE_ICON: Record<IntelEventType, string> = {
  ai: 'neurology',
  anomaly: 'bolt',
  announcement: 'campaign',
  rating: 'star',
}

const INTEL_POOL: { type: IntelEventType; title: string; symbol?: string; impact: IntelEvent['impact'] }[] = [
  { type: 'ai', title: 'AI 模型检测到英伟达期权异常看涨流入', symbol: 'NVDA', impact: 'positive' },
  { type: 'anomaly', title: '特斯拉盘中成交量异常放大 3.2 倍', symbol: 'TSLA', impact: 'neutral' },
  { type: 'announcement', title: '苹果宣布新一轮 900 亿美元股票回购计划', symbol: 'AAPL', impact: 'positive' },
  { type: 'rating', title: '高盛上调微软目标价至 520 美元', symbol: 'MSFT', impact: 'positive' },
  { type: 'anomaly', title: '腾讯控股北向资金单日净流出超 8 亿港元', symbol: '0700.HK', impact: 'negative' },
  { type: 'ai', title: 'AI 情绪引擎标记比特币社交媒体情绪转向看空', symbol: 'BTC', impact: 'negative' },
  { type: 'announcement', title: '贵州茅台公布年度分红方案，派息率提升', symbol: '600519.SS', impact: 'positive' },
  { type: 'rating', title: '摩根士丹利下调宁德时代评级至「中性」', symbol: '300750.SZ', impact: 'negative' },
  { type: 'anomaly', title: '标普500期权 Put/Call 比率跌破 0.6', impact: 'neutral' },
  { type: 'ai', title: 'AI 组合优化建议减仓高波动加密资产敞口', impact: 'neutral' },
  { type: 'announcement', title: '美联储会议纪要显示官员对降息路径分歧扩大', impact: 'negative' },
  { type: 'rating', title: '摩根大通维持亚马逊「增持」评级，目标价上调', symbol: 'AMZN', impact: 'positive' },
]

export function generateIntelEvents(): IntelEvent[] {
  const rand = mulberry32(hashSeed('intel-timeline'))
  const baseMinute = 9 * 60 + 15 // 09:15 起
  return INTEL_POOL.map((item, i) => {
    const minute = (baseMinute + Math.floor(i * 7 + rand() * 5)) % (24 * 60)
    const hh = String(Math.floor(minute / 60)).padStart(2, '0')
    const mm = String(minute % 60).padStart(2, '0')
    return {
      id: `intel-${i}`,
      type: item.type,
      title: item.title,
      symbol: item.symbol,
      time: `${hh}:${mm}`,
      impact: item.impact,
    }
  }).reverse()
}

/* =========================================================================
 * 7) 外汇监控：交叉汇率 / 央行
 * ========================================================================= */

export const FX_CURRENCIES = ['USD', 'EUR', 'JPY', 'GBP', 'CNY', 'AUD', 'CHF']

// 各币种相对 USD 的基准汇率（1 USD = N 单位）
const FX_BASE_PER_USD: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  JPY: 154.3,
  GBP: 0.79,
  CNY: 7.22,
  AUD: 1.54,
  CHF: 0.88,
}

export function generateFxMatrix(): number[][] {
  const rand = mulberry32(hashSeed('fx-cross'))
  const n = FX_CURRENCIES.length
  return FX_CURRENCIES.map((base, i) =>
    FX_CURRENCIES.map((quote, j) => {
      if (i === j) return 1
      const jitter = 1 + (rand() - 0.5) * 0.004
      const rate = (FX_BASE_PER_USD[quote] / FX_BASE_PER_USD[base]) * jitter
      return +rate.toFixed(rate >= 100 ? 2 : rate >= 10 ? 3 : 4)
    }),
  )
}

export type CentralBank = {
  currency: string
  bank: string
  rate: number
  lastAction: string
  lastChangeBps: number
  nextMeeting: string
  daysUntil: number
}

const CENTRAL_BANK_DEFS: Omit<CentralBank, 'rate' | 'lastChangeBps' | 'daysUntil'>[] = [
  { currency: 'USD', bank: '美联储 Fed', lastAction: '维持不变', nextMeeting: '12-18' },
  { currency: 'EUR', bank: '欧洲央行 ECB', lastAction: '降息 25bp', nextMeeting: '12-12' },
  { currency: 'JPY', bank: '日本央行 BoJ', lastAction: '加息 15bp', nextMeeting: '12-19' },
  { currency: 'GBP', bank: '英格兰银行 BoE', lastAction: '维持不变', nextMeeting: '12-19' },
  { currency: 'CNY', bank: '中国人民银行 PBoC', lastAction: 'MLF 维持不变', nextMeeting: '12-20' },
  { currency: 'AUD', bank: '澳洲联储 RBA', lastAction: '维持不变', nextMeeting: '12-10' },
  { currency: 'CHF', bank: '瑞士央行 SNB', lastAction: '降息 25bp', nextMeeting: '12-12' },
]

export function generateCentralBanks(): CentralBank[] {
  const rand = mulberry32(hashSeed('central-banks'))
  return CENTRAL_BANK_DEFS.map((def) => {
    const rate = +(0.1 + rand() * 5.2).toFixed(2)
    const lastChangeBps = def.lastAction.includes('降息')
      ? -25
      : def.lastAction.includes('加息')
        ? 15
        : 0
    const daysUntil = 3 + Math.floor(rand() * 40)
    return { ...def, rate, lastChangeBps, daysUntil }
  })
}

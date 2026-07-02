// 各扩展面板的模拟数据（期权链、预测市场、持仓、告警、AI 分析、热力图）
import { mulberry32, type Quote } from './market-data'

function seedFrom(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function seededRand(key: string) {
  return mulberry32(seedFrom(key))
}

/* ---------- 新闻情绪（确定性） ---------- */

export type Sentiment = 'bullish' | 'bearish' | 'neutral'

export function newsSentiment(headline: string): Sentiment {
  const bullish = ['增长', '超预期', '新高', '扩建', '追加', '升', '获批', '突破', '提振', '宽松', '降息']
  const bearish = ['下跌', '跌破', '干预', '警告', '减产', '风险', '下调', '回落', '亏损', '裁员']
  let score = 0
  for (const w of bullish) if (headline.includes(w)) score += 1
  for (const w of bearish) if (headline.includes(w)) score -= 1
  if (score > 0) return 'bullish'
  if (score < 0) return 'bearish'
  return 'neutral'
}

export const SENTIMENT_LABEL: Record<Sentiment, string> = {
  bullish: '看多',
  bearish: '看空',
  neutral: '中性',
}

/* ---------- 期权链 + 希腊字母 ---------- */

export type OptionRow = {
  strike: number
  callIv: number
  callDelta: number
  callGamma: number
  callTheta: number
  callVega: number
  callOi: number
  callVol: number
  putIv: number
  putDelta: number
  putOi: number
  putVol: number
  itmCall: boolean
}

function normCdf(x: number): number {
  // Abramowitz-Stegun 近似
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989423 * Math.exp((-x * x) / 2)
  let p =
    d *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  if (x > 0) p = 1 - p
  return p
}

export function generateOptionChain(symbol: string, spot: number): OptionRow[] {
  const rand = seededRand(symbol + 'opt')
  const step = spot >= 1000 ? 20 : spot >= 200 ? 5 : spot >= 50 ? 2.5 : 1
  const atm = Math.round(spot / step) * step
  const rows: OptionRow[] = []
  const t = 21 / 365 // 到期 21 天
  const r = 0.04
  for (let i = -6; i <= 6; i++) {
    const strike = +(atm + i * step).toFixed(2)
    if (strike <= 0) continue
    const iv = 0.22 + Math.abs(i) * 0.006 + rand() * 0.03 // 波动率微笑
    const d1 =
      (Math.log(spot / strike) + (r + (iv * iv) / 2) * t) / (iv * Math.sqrt(t))
    const d2 = d1 - iv * Math.sqrt(t)
    const callDelta = normCdf(d1)
    const putDelta = callDelta - 1
    const gamma =
      (0.3989423 * Math.exp((-d1 * d1) / 2)) / (spot * iv * Math.sqrt(t))
    const vega = (spot * 0.3989423 * Math.exp((-d1 * d1) / 2) * Math.sqrt(t)) / 100
    const theta =
      (-(spot * 0.3989423 * Math.exp((-d1 * d1) / 2) * iv) /
        (2 * Math.sqrt(t)) -
        r * strike * Math.exp(-r * t) * normCdf(d2)) /
      365
    rows.push({
      strike,
      callIv: iv,
      callDelta,
      callGamma: gamma,
      callTheta: theta,
      callVega: vega,
      callOi: Math.floor((8000 - Math.abs(i) * 900) * (0.6 + rand())),
      callVol: Math.floor((3200 - Math.abs(i) * 380) * (0.5 + rand())),
      putIv: iv + 0.008,
      putDelta,
      putOi: Math.floor((7600 - Math.abs(i) * 850) * (0.6 + rand())),
      putVol: Math.floor((3000 - Math.abs(i) * 360) * (0.5 + rand())),
      itmCall: strike < spot,
    })
  }
  return rows
}

/* ---------- 预测市场（Polymarket 风格） ---------- */

export type PredictionMarket = {
  id: string
  question: string
  category: string
  yes: number // 0-100 概率
  volume: number
  endDate: string
}

export const PREDICTION_MARKETS: PredictionMarket[] = [
  { id: 'p1', question: '美联储 12 月是否降息 25 个基点？', category: '宏观', yes: 78, volume: 4_280_000, endDate: '12-18' },
  { id: 'p2', question: '英伟达 Q4 营收是否超 400 亿美元？', category: '财报', yes: 64, volume: 2_150_000, endDate: '02-26' },
  { id: 'p3', question: '比特币年底是否突破 10 万美元？', category: '加密', yes: 57, volume: 8_940_000, endDate: '12-31' },
  { id: 'p4', question: '标普500 本季度是否创历史新高？', category: '股指', yes: 71, volume: 3_610_000, endDate: '12-31' },
  { id: 'p5', question: 'OPEC+ 是否进一步延长减产？', category: '能源', yes: 45, volume: 1_720_000, endDate: '01-15' },
  { id: 'p6', question: '苹果是否在明年发布 AI 硬件新品？', category: '科技', yes: 62, volume: 2_030_000, endDate: '06-30' },
]

export function tickPrediction(m: PredictionMarket): PredictionMarket {
  const drift = (Math.random() - 0.5) * 1.4
  const yes = Math.min(97, Math.max(3, m.yes + drift))
  return { ...m, yes, volume: m.volume + Math.floor(Math.random() * 40_000) }
}

/* ---------- 持仓 / 多资产交易 ---------- */

export type Position = {
  symbol: string
  name: string
  asset: '股票' | '加密' | '永续'
  qty: number
  avgCost: number
}

export const INITIAL_POSITIONS: Position[] = [
  { symbol: 'AAPL', name: '苹果', asset: '股票', qty: 200, avgCost: 205.3 },
  { symbol: 'NVDA', name: '英伟达', asset: '股票', qty: 500, avgCost: 118.6 },
  { symbol: 'TSLA', name: '特斯拉', asset: '股票', qty: 150, avgCost: 240.1 },
  { symbol: 'BTC', name: '比特币永续', asset: '永续', qty: 2, avgCost: 88_400 },
  { symbol: '0700.HK', name: '腾讯控股', asset: '股票', qty: 1000, avgCost: 360.0 },
]

/* ---------- 告警 ---------- */

export type Alert = {
  id: string
  symbol: string
  condition: string
  status: 'active' | 'triggered'
  channel: string
}

export const INITIAL_ALERTS: Alert[] = [
  { id: 'a1', symbol: 'NVDA', condition: '价格 ≥ 145.00', status: 'active', channel: '应用内 · 邮件' },
  { id: 'a2', symbol: 'AAPL', condition: 'RSI(14) < 30', status: 'active', channel: '应用内' },
  { id: 'a3', symbol: 'TSLA', condition: '成交量 > 1 亿', status: 'triggered', channel: 'Webhook' },
  { id: 'a4', symbol: 'BTC', condition: '价格 ≤ 92,000', status: 'active', channel: '应用内 · Telegram' },
  { id: 'a5', symbol: '600519.SS', condition: '突破 20 日均线', status: 'active', channel: '邮件' },
]

/* ---------- AI 分析 ---------- */

export type AiAnalysis = {
  score: number // 0-100
  rating: string
  target: number
  summary: string
  drivers: { label: string; positive: boolean }[]
}

export function getAiAnalysis(quote: Quote): AiAnalysis {
  const rand = seededRand(quote.symbol + 'ai')
  const momentum = (quote.price - quote.prevClose) / quote.prevClose
  const base = 50 + momentum * 900 + (rand() - 0.5) * 24
  const score = Math.min(96, Math.max(8, Math.round(base)))
  const rating =
    score >= 75 ? '强烈看多' : score >= 58 ? '看多' : score >= 42 ? '中性' : score >= 25 ? '看空' : '强烈看空'
  const target = +(quote.price * (1 + (score - 50) / 250)).toFixed(2)
  const driverPool = [
    { label: '机构资金净流入连续 5 日为正', positive: true },
    { label: '相对强弱指标处于健康区间', positive: true },
    { label: '近期新闻情绪偏正面', positive: score >= 50 },
    { label: '期权看涨/看跌比率上升', positive: score >= 50 },
    { label: '估值高于行业中位数', positive: false },
    { label: '短期波动率抬升', positive: score < 50 },
  ]
  const drivers = driverPool
    .filter(() => rand() > 0.25)
    .slice(0, 4)
  const summary =
    score >= 58
      ? `${quote.name}近期动能积极，多空资金结构偏向买方，AI 综合评分 ${score}/100，给予「${rating}」判断。`
      : score >= 42
        ? `${quote.name}多空力量相对均衡，建议观望关键价位突破，AI 综合评分 ${score}/100。`
        : `${quote.name}短期承压，抛压与波动率上升，AI 综合评分 ${score}/100，给予「${rating}」判断。`
  return { score, rating, target, summary, drivers }
}

/* ---------- 板块热力图 ---------- */

export type HeatTile = {
  symbol: string
  name: string
  changePct: number
  weight: number
}

export type HeatSector = {
  name: string
  tiles: HeatTile[]
}

const HEATMAP_DEF: { name: string; tiles: [string, string, number][] }[] = [
  {
    name: '科技',
    tiles: [
      ['AAPL', '苹果', 6], ['MSFT', '微软', 6], ['NVDA', '英伟达', 8],
      ['GOOGL', '谷歌', 5], ['META', 'Meta', 4], ['AVGO', '博通', 3],
    ],
  },
  {
    name: '消费',
    tiles: [
      ['AMZN', '亚马逊', 6], ['TSLA', '特斯拉', 5], ['MCD', '麦当劳', 2],
      ['NKE', '耐克', 2], ['SBUX', '星巴克', 2],
    ],
  },
  {
    name: '金融',
    tiles: [
      ['JPM', '摩根大通', 4], ['BAC', '美银', 3], ['GS', '高盛', 2], ['V', 'Visa', 3],
    ],
  },
  {
    name: '中港',
    tiles: [
      ['0700.HK', '腾讯', 5], ['9988.HK', '阿里', 4],
      ['600519.SS', '茅台', 3], ['300750.SZ', '宁德', 3],
    ],
  },
  {
    name: '能源医药',
    tiles: [
      ['XOM', '埃克森', 3], ['CVX', '雪佛龙', 2], ['LLY', '礼来', 4], ['UNH', '联合健康', 3],
    ],
  },
]

export function generateHeatmap(): HeatSector[] {
  const day = new Date().getUTCDate()
  return HEATMAP_DEF.map((sec) => ({
    name: sec.name,
    tiles: sec.tiles.map(([symbol, name, weight]) => {
      const rand = seededRand(symbol + 'heat' + day)
      return {
        symbol,
        name,
        weight,
        changePct: +((rand() - 0.46) * 7).toFixed(2),
      }
    }),
  }))
}

export function heatColor(pct: number): string {
  // 返回 CSS 变量驱动的强度类
  const clamped = Math.max(-3.5, Math.min(3.5, pct))
  const intensity = Math.abs(clamped) / 3.5
  const dir = pct >= 0 ? 'up' : 'down'
  const alpha = (0.15 + intensity * 0.75).toFixed(2)
  return `color-mix(in srgb, var(--term-${dir}) ${Math.round(Number(alpha) * 100)}%, transparent)`
}

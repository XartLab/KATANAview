// 量化回测数据模型 + 确定性示例数据
// 模型对齐 coding-kitties/investing-algorithm-framework 的回测报告：
// 权益曲线、回撤序列、月度收益矩阵、成交明细、策略指标、策略定义规则。
// 所有随机使用种子发生器，保证 SSR 与客户端首屏一致。

import { mulberry32 } from './market-data'

/* ─── 种子哈希 ─────────────────────────────────────────── */

function hash(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/* ─── 类型 ─────────────────────────────────────────────── */

export type EquityPoint = {
  /** ISO 日期 YYYY-MM-DD */
  date: string
  /** 组合净值 */
  equity: number
  /** 基准净值（买入持有） */
  benchmark: number
  /** 当前回撤（<=0，单位比例，如 -0.12 = -12%） */
  drawdown: number
}

export type Trade = {
  id: string
  symbol: string
  side: 'LONG' | 'SHORT'
  entryDate: string
  exitDate: string
  entryPrice: number
  exitPrice: number
  size: number
  /** 净盈亏（金额） */
  pnl: number
  /** 收益率（比例） */
  pnlPct: number
  /** 持仓时长（天） */
  holdingDays: number
  status: 'WIN' | 'LOSS'
}

export type StrategyMetrics = {
  /** 总收益率 */
  totalReturn: number
  /** 年化收益率 CAGR */
  cagr: number
  /** 夏普比率 */
  sharpe: number
  /** 索提诺比率 */
  sortino: number
  /** 最大回撤（<=0） */
  maxDrawdown: number
  /** 卡玛比率 = CAGR / |MaxDD| */
  calmar: number
  /** 波动率（年化） */
  volatility: number
  /** 胜率 */
  winRate: number
  /** 盈亏比 */
  profitFactor: number
  /** 交易次数 */
  totalTrades: number
  /** 平均持仓天数 */
  avgHoldingDays: number
  /** 最佳单笔收益率 */
  bestTrade: number
  /** 最差单笔收益率 */
  worstTrade: number
  /** 期末净值（以 1 为初始） */
  finalEquity: number
  /** 暴露度（持仓时间占比） */
  exposure: number
}

export type StrategyRule = {
  /** 规则类别 */
  kind: 'entry' | 'exit' | 'sizing' | 'risk'
  label: string
  value: string
  icon: string
}

export type MonthlyReturn = {
  year: number
  /** 0-11 */
  month: number
  /** 收益率（比例） */
  ret: number
}

export type BacktestResult = {
  id: string
  name: string
  /** 简短描述 */
  description: string
  symbol: string
  timeframe: string
  startDate: string
  endDate: string
  initialCapital: number
  metrics: StrategyMetrics
  equity: EquityPoint[]
  trades: Trade[]
  monthly: MonthlyReturn[]
  rules: StrategyRule[]
}

/* ─── 序列生成 ─────────────────────────────────────────── */

const SYMBOLS = ['BTC/USDT', 'ETH/USDT', 'AAPL', 'NVDA', 'SPY', 'SOL/USDT']

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** 生成一条策略的每日权益曲线（含回撤与基准） */
function genEquity(
  seed: string,
  days: number,
  startDate: string,
  annualDrift: number,
  annualVol: number,
  benchDrift: number,
): EquityPoint[] {
  const rand = mulberry32(hash(seed + ':eq'))
  const dailyDrift = annualDrift / 252
  const dailyVol = annualVol / Math.sqrt(252)
  const benchDaily = benchDrift / 252
  const benchVol = 0.9 / Math.sqrt(252)

  const out: EquityPoint[] = []
  let equity = 1
  let bench = 1
  let peak = 1
  for (let i = 0; i < days; i++) {
    // Box-Muller 近似正态
    const u1 = Math.max(1e-9, rand())
    const u2 = rand()
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
    const zb = Math.sqrt(-2 * Math.log(Math.max(1e-9, rand()))) * Math.cos(2 * Math.PI * rand())
    equity *= 1 + dailyDrift + dailyVol * z
    bench *= 1 + benchDaily + benchVol * zb
    if (equity > peak) peak = equity
    const drawdown = equity / peak - 1
    out.push({
      date: addDays(startDate, i),
      equity: +equity.toFixed(4),
      benchmark: +bench.toFixed(4),
      drawdown: +drawdown.toFixed(4),
    })
  }
  return out
}

/** 从权益曲线派生月度收益矩阵 */
function genMonthly(equity: EquityPoint[]): MonthlyReturn[] {
  const byMonth = new Map<string, { first: number; last: number; y: number; m: number }>()
  for (const p of equity) {
    const d = new Date(p.date + 'T00:00:00Z')
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth()
    const key = `${y}-${m}`
    const cur = byMonth.get(key)
    if (!cur) byMonth.set(key, { first: p.equity, last: p.equity, y, m })
    else cur.last = p.equity
  }
  return [...byMonth.values()].map(({ first, last, y, m }) => ({
    year: y,
    month: m,
    ret: +(last / first - 1).toFixed(4),
  }))
}

/** 生成成交明细 */
function genTrades(seed: string, count: number, startDate: string, winRate: number): Trade[] {
  const rand = mulberry32(hash(seed + ':tr'))
  const out: Trade[] = []
  let cursor = 4
  for (let i = 0; i < count; i++) {
    const symbol = SYMBOLS[Math.floor(rand() * SYMBOLS.length)]
    const side: 'LONG' | 'SHORT' = rand() > 0.22 ? 'LONG' : 'SHORT'
    const holdingDays = 1 + Math.floor(rand() * 18)
    const entryDate = addDays(startDate, cursor)
    const exitDate = addDays(entryDate, holdingDays)
    cursor += 1 + Math.floor(rand() * 6)

    const base =
      symbol.includes('BTC') ? 42000 + rand() * 26000 :
      symbol.includes('ETH') ? 2200 + rand() * 1600 :
      symbol.includes('SOL') ? 90 + rand() * 140 :
      symbol === 'NVDA' ? 90 + rand() * 60 :
      symbol === 'AAPL' ? 170 + rand() * 60 :
      420 + rand() * 120

    const isWin = rand() < winRate
    // 盈利单收益偏大，亏损单收益偏小（正期望）
    let pnlPct = isWin
      ? 0.004 + rand() * 0.085
      : -(0.003 + rand() * 0.05)
    if (side === 'SHORT') pnlPct *= 1 // 已按方向归一
    const entryPrice = +base.toFixed(base < 10 ? 4 : 2)
    const exitPrice = +(entryPrice * (1 + pnlPct)).toFixed(base < 10 ? 4 : 2)
    const notional = 5000 + rand() * 15000
    const size = +(notional / entryPrice).toFixed(4)
    const pnl = +(notional * pnlPct).toFixed(2)

    out.push({
      id: `T${(i + 1).toString().padStart(4, '0')}`,
      symbol,
      side,
      entryDate,
      exitDate,
      entryPrice,
      exitPrice,
      size,
      pnl,
      pnlPct: +pnlPct.toFixed(4),
      holdingDays,
      status: pnlPct >= 0 ? 'WIN' : 'LOSS',
    })
  }
  return out
}

/** 由权益曲线与成交派生完整指标 */
function computeMetrics(
  equity: EquityPoint[],
  trades: Trade[],
  years: number,
): StrategyMetrics {
  const finalEquity = equity[equity.length - 1].equity
  const totalReturn = finalEquity - 1
  const cagr = Math.pow(finalEquity, 1 / years) - 1
  const maxDrawdown = Math.min(...equity.map((p) => p.drawdown))

  // 日收益
  const rets: number[] = []
  for (let i = 1; i < equity.length; i++) {
    rets.push(equity[i].equity / equity[i - 1].equity - 1)
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length
  const std = Math.sqrt(variance)
  const downside = Math.sqrt(
    rets.filter((r) => r < 0).reduce((a, b) => a + b * b, 0) / rets.length,
  )
  const volatility = std * Math.sqrt(252)
  const sharpe = std === 0 ? 0 : (mean / std) * Math.sqrt(252)
  const sortino = downside === 0 ? 0 : (mean / downside) * Math.sqrt(252)
  const calmar = maxDrawdown === 0 ? 0 : cagr / Math.abs(maxDrawdown)

  const wins = trades.filter((t) => t.status === 'WIN')
  const losses = trades.filter((t) => t.status === 'LOSS')
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0)
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.pnl, 0))
  const winRate = trades.length ? wins.length / trades.length : 0
  const profitFactor = grossLoss === 0 ? grossWin : grossWin / grossLoss
  const avgHoldingDays =
    trades.reduce((a, t) => a + t.holdingDays, 0) / (trades.length || 1)
  const bestTrade = Math.max(...trades.map((t) => t.pnlPct))
  const worstTrade = Math.min(...trades.map((t) => t.pnlPct))
  const totalHold = trades.reduce((a, t) => a + t.holdingDays, 0)
  const exposure = Math.min(0.99, totalHold / equity.length)

  return {
    totalReturn: +totalReturn.toFixed(4),
    cagr: +cagr.toFixed(4),
    sharpe: +sharpe.toFixed(2),
    sortino: +sortino.toFixed(2),
    maxDrawdown: +maxDrawdown.toFixed(4),
    calmar: +calmar.toFixed(2),
    volatility: +volatility.toFixed(4),
    winRate: +winRate.toFixed(4),
    profitFactor: +profitFactor.toFixed(2),
    totalTrades: trades.length,
    avgHoldingDays: +avgHoldingDays.toFixed(1),
    bestTrade: +bestTrade.toFixed(4),
    worstTrade: +worstTrade.toFixed(4),
    finalEquity: +finalEquity.toFixed(4),
    exposure: +exposure.toFixed(4),
  }
}

/* ─── 策略定义 ─────────────────────────────────────────── */

const RULE_SETS: Record<string, StrategyRule[]> = {
  golden: [
    { kind: 'entry', label: '入场信号', value: '收盘价上穿 EMA(50) 且 EMA(50) > EMA(200)', icon: 'trending_up' },
    { kind: 'exit', label: '离场信号', value: '收盘价下穿 EMA(50) 或触发止损', icon: 'trending_down' },
    { kind: 'sizing', label: '仓位管理', value: '固定风险 2% 账户权益 / ATR(14) 定量', icon: 'account_balance_wallet' },
    { kind: 'risk', label: '止损', value: '入场价下方 2×ATR(14)', icon: 'shield' },
    { kind: 'risk', label: '止盈', value: '风险回报比 1 : 3', icon: 'flag' },
    { kind: 'risk', label: '冷却期', value: '离场后 3 根 K 线禁止再入场', icon: 'timer' },
  ],
  meanrev: [
    { kind: 'entry', label: '入场信号', value: 'RSI(14) < 30 且价格触及布林下轨', icon: 'trending_up' },
    { kind: 'exit', label: '离场信号', value: 'RSI(14) > 55 或回归中轨', icon: 'trending_down' },
    { kind: 'sizing', label: '仓位管理', value: '凯利分数 0.5×，单笔上限 15% 权益', icon: 'account_balance_wallet' },
    { kind: 'risk', label: '止损', value: '入场价下方 3%', icon: 'shield' },
    { kind: 'risk', label: '最大持仓', value: '同时持有不超过 4 个标的', icon: 'inventory_2' },
  ],
  breakout: [
    { kind: 'entry', label: '入场信号', value: '突破 20 日高点 + 成交量放大 1.5×', icon: 'trending_up' },
    { kind: 'exit', label: '离场信号', value: '跌破 10 日低点（吊灯止损）', icon: 'trending_down' },
    { kind: 'sizing', label: '仓位管理', value: '波动率目标 15% 年化，动态调仓', icon: 'account_balance_wallet' },
    { kind: 'risk', label: '止损', value: '吊灯止损 3×ATR(22)', icon: 'shield' },
    { kind: 'risk', label: '每日风险上限', value: '单日最大亏损 6% 停止交易', icon: 'block' },
  ],
  momentum: [
    { kind: 'entry', label: '入场信号', value: '12-1 月动量排名前 20% 且 MACD 金叉', icon: 'trending_up' },
    { kind: 'exit', label: '离场信号', value: '动量排名跌出前 40% 月末调仓', icon: 'trending_down' },
    { kind: 'sizing', label: '仓位管理', value: '等权重 + 波动率倒数加权', icon: 'account_balance_wallet' },
    { kind: 'risk', label: '再平衡', value: '每月末再平衡一次', icon: 'sync' },
  ],
}

/* ─── 策略元信息 ───────────────────────────────────────── */

type StrategySpec = {
  id: string
  name: string
  description: string
  symbol: string
  timeframe: string
  ruleSet: keyof typeof RULE_SETS
  annualDrift: number
  annualVol: number
  benchDrift: number
  tradeCount: number
  winRate: number
}

const SPECS: StrategySpec[] = [
  {
    id: 'golden-cross',
    name: '黄金交叉趋势',
    description: 'EMA 双均线趋势跟踪，捕捉中期趋势',
    symbol: 'BTC/USDT',
    timeframe: '4h',
    ruleSet: 'golden',
    annualDrift: 0.38,
    annualVol: 0.19,
    benchDrift: 0.22,
    tradeCount: 86,
    winRate: 0.52,
  },
  {
    id: 'mean-reversion',
    name: '布林均值回归',
    description: 'RSI + 布林带超卖反弹，高胜率短周期',
    symbol: 'ETH/USDT',
    timeframe: '1h',
    ruleSet: 'meanrev',
    annualDrift: 0.29,
    annualVol: 0.13,
    benchDrift: 0.20,
    tradeCount: 214,
    winRate: 0.63,
  },
  {
    id: 'breakout',
    name: '通道突破',
    description: '唐奇安通道突破 + 量能确认，趋势加速段获利',
    symbol: 'SOL/USDT',
    timeframe: '1d',
    ruleSet: 'breakout',
    annualDrift: 0.47,
    annualVol: 0.27,
    benchDrift: 0.25,
    tradeCount: 62,
    winRate: 0.44,
  },
  {
    id: 'momentum',
    name: '横截面动量',
    description: '多标的动量轮动，月度再平衡',
    symbol: '多标的组合',
    timeframe: '1d',
    ruleSet: 'momentum',
    annualDrift: 0.24,
    annualVol: 0.11,
    benchDrift: 0.16,
    tradeCount: 48,
    winRate: 0.58,
  },
]

/* ─── 构建单条回测结果 ─────────────────────────────────── */

const START_DATE = '2023-01-02'
const DAYS = 730 // 约 2 年
const YEARS = DAYS / 365
const INITIAL_CAPITAL = 100_000

function buildResult(spec: StrategySpec): BacktestResult {
  const equity = genEquity(
    spec.id,
    DAYS,
    START_DATE,
    spec.annualDrift,
    spec.annualVol,
    spec.benchDrift,
  )
  const trades = genTrades(spec.id, spec.tradeCount, START_DATE, spec.winRate)
  const monthly = genMonthly(equity)
  const metrics = computeMetrics(equity, trades, YEARS)
  return {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    symbol: spec.symbol,
    timeframe: spec.timeframe,
    startDate: START_DATE,
    endDate: equity[equity.length - 1].date,
    initialCapital: INITIAL_CAPITAL,
    metrics,
    equity,
    trades,
    monthly,
    rules: RULE_SETS[spec.ruleSet],
  }
}

/* ─── 导出：所有回测结果（模块级缓存，确定性） ─────────── */

export const BACKTESTS: BacktestResult[] = SPECS.map(buildResult)

export const PRIMARY_BACKTEST = BACKTESTS[0]

export function getBacktest(id: string): BacktestResult | undefined {
  return BACKTESTS.find((b) => b.id === id)
}

/* ─── 格式化辅助 ───────────────────────────────────────── */

export function fmtPctSigned(v: number, digits = 2): string {
  return (v >= 0 ? '+' : '') + (v * 100).toFixed(digits) + '%'
}

export function fmtPctPlain(v: number, digits = 2): string {
  return (v * 100).toFixed(digits) + '%'
}

export function fmtMoney(v: number): string {
  const sign = v < 0 ? '-' : ''
  const abs = Math.abs(v)
  if (abs >= 1_000_000) return sign + '$' + (abs / 1_000_000).toFixed(2) + 'M'
  if (abs >= 1_000) return sign + '$' + (abs / 1_000).toFixed(1) + 'K'
  return sign + '$' + abs.toFixed(0)
}

export function fmtRatio(v: number): string {
  return v.toFixed(2)
}

export function fmtNum(v: number): string {
  return v.toLocaleString('en-US')
}

const MONTH_LABELS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
export function monthLabel(m: number): string {
  return MONTH_LABELS[m]
}

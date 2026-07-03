// 回测演示数据 —— 契约类型对齐 workbench-kernel docs/tv-study/03-strategy-tester-backtest-ui.md §1
// （broker-neutral、可序列化、纯展示层消费）；fixture 生成器复用 market-data 的
// mulberry32 确定性 PRNG（同 symbol + seed 每次生成完全一致）

import { hashSeed, mulberry32, INITIAL_QUOTES } from './market-data'

/* ---------- 契约类型（引擎喂前端的形状，只读、可序列化） ---------- */

export type BacktestMeta = {
  strategyName: string
  symbol: string
  interval: string
  from: number // epoch ms, UTC
  to: number // epoch ms, UTC
  initialCapital: number
  currency: string
  params: Record<string, unknown>
}

export type BacktestTrade = {
  id: string
  symbol: string
  side: 'long' | 'short'
  entryTime: number // epoch ms, UTC
  entryPrice: number
  exitTime?: number // 未平仓则空
  exitPrice?: number
  qty: number
  pnl?: number // 该回合净盈亏（含费）
  pnlPct?: number
  commission?: number
  runup?: number // 最大有利偏移 MFE
  drawdown?: number // 最大不利偏移 MAE
  signalEntry?: string
  signalExit?: string
}

export type EquityPoint = {
  time: number // epoch ms, UTC
  equity: number // 账户权益
  drawdown: number // 当前回撤（<= 0，从峰值算）
  drawdownPct?: number
  buyHold?: number // 基准：买入持有
}

export type BacktestMetrics = {
  netProfit: number
  netProfitPct: number
  grossProfit: number
  grossLoss: number
  totalTrades: number
  winningTrades: number
  losingTrades: number
  percentProfitable: number // 胜率
  profitFactor: number // 毛利/毛损
  maxDrawdown: number
  maxDrawdownPct: number
  avgTrade: number
  avgWin: number
  avgLoss: number
  avgWinLossRatio: number // 盈亏比
  largestWin: number
  largestLoss: number
  sharpe?: number
  sortino?: number
  maxConsecWins?: number
  maxConsecLosses?: number
  avgBarsInTrade?: number
  commissionPaid?: number
}

export type BacktestResult = {
  meta: BacktestMeta
  trades: BacktestTrade[]
  equityCurve: EquityPoint[]
  metrics: BacktestMetrics
}

/* ---------- fixture 生成器 ---------- */

const DAY_MS = 86_400_000
const round2 = (v: number) => Math.round(v * 100) / 100

// 确定性回测结果：~60-120 回合铺满近一年，资金曲线由回合盈亏累加而来，
// 指标由曲线/回合计算（非拍脑袋数字）
export function generateBacktestResult(symbol: string, seed = 1): BacktestResult {
  const rand = mulberry32((hashSeed(symbol + '#backtest') ^ seed) >>> 0)
  const basePrice = INITIAL_QUOTES.find((q) => q.symbol === symbol)?.prevClose ?? 100
  const initialCapital = 1_000_000
  const to = Math.floor(Date.now() / DAY_MS) * DAY_MS
  const from = to - 365 * DAY_MS

  const tradeCount = 60 + Math.floor(rand() * 61) // 60–120
  const avgGapMs = (365 * DAY_MS) / tradeCount

  const trades: BacktestTrade[] = []
  let cursor = from
  let price = basePrice
  const firstPrice = basePrice

  for (let i = 0; i < tradeCount; i++) {
    cursor += avgGapMs * (0.4 + rand() * 1.2)
    // 价格路径：围绕基准价的随机游走
    price = Math.max(basePrice * 0.3, price * (1 + (rand() - 0.5) * 0.05))
    const side: BacktestTrade['side'] = rand() < 0.7 ? 'long' : 'short'
    const win = rand() < 0.54
    const movePct = win ? 0.005 + rand() * 0.05 : -(0.004 + rand() * 0.035)
    const dir = side === 'long' ? 1 : -1
    const entryPrice = round2(price)
    const exitPrice = round2(entryPrice * (1 + movePct * dir))
    const holdMs = Math.floor((0.5 + rand() * 8) * DAY_MS)
    const entryTime = Math.floor(cursor)
    const exitTime = Math.min(entryTime + holdMs, to)
    const qty = Math.max(1, Math.floor((initialCapital * 0.1) / entryPrice))
    const commission = round2(entryPrice * qty * 0.0005 * 2)
    const gross = (exitPrice - entryPrice) * qty * dir
    const pnl = round2(gross - commission)
    trades.push({
      id: `bt-${i + 1}`,
      symbol,
      side,
      entryTime,
      entryPrice,
      exitTime,
      exitPrice,
      qty,
      pnl,
      pnlPct: round2((pnl / (entryPrice * qty)) * 100),
      commission,
      signalEntry: side === 'long' ? 'L-breakout' : 'S-fade',
      signalExit: win ? 'target' : 'stop',
    })
    price = exitPrice
  }

  // 资金曲线：起点 + 每回合平仓时刻一个点；回撤从运行峰值算。
  // 持仓期可重叠 → 平仓顺序 ≠ 开仓顺序，按平仓时间结算；
  // 时间戳严格递增（lightweight-charts setData 要求 asc 且不重复）
  const settled = [...trades].sort(
    (a, b) => (a.exitTime ?? a.entryTime) - (b.exitTime ?? b.entryTime),
  )
  const equityCurve: EquityPoint[] = [
    { time: from, equity: initialCapital, drawdown: 0, drawdownPct: 0, buyHold: initialCapital },
  ]
  let equity = initialCapital
  let peak = initialCapital
  let lastTime = from
  for (const t of settled) {
    equity = round2(equity + (t.pnl ?? 0))
    peak = Math.max(peak, equity)
    const drawdown = round2(equity - peak)
    lastTime = Math.max((t.exitTime ?? t.entryTime), lastTime + 1000)
    equityCurve.push({
      time: lastTime,
      equity,
      drawdown,
      drawdownPct: round2((drawdown / peak) * 100),
      buyHold: round2(initialCapital * ((t.exitPrice ?? t.entryPrice) / firstPrice)),
    })
  }

  // 指标：全部由回合/曲线推导
  const pnls = trades.map((t) => t.pnl ?? 0)
  const wins = pnls.filter((p) => p > 0)
  const losses = pnls.filter((p) => p <= 0)
  const grossProfit = round2(wins.reduce((a, b) => a + b, 0))
  const grossLoss = round2(Math.abs(losses.reduce((a, b) => a + b, 0)))
  const netProfit = round2(equity - initialCapital)
  const maxDrawdown = Math.abs(Math.min(...equityCurve.map((p) => p.drawdown)))
  const maxDrawdownPct = Math.abs(Math.min(...equityCurve.map((p) => p.drawdownPct ?? 0)))

  // sharpe 近似：逐回合收益的均值/标准差，按年 252 交易日折算
  const rets = equityCurve.slice(1).map((p, i) => {
    const prev = equityCurve[i].equity
    return prev > 0 ? (p.equity - prev) / prev : 0
  })
  const mean = rets.reduce((a, b) => a + b, 0) / Math.max(1, rets.length)
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length)
  const std = Math.sqrt(variance)
  const sharpe = std > 0 ? round2((mean / std) * Math.sqrt(252)) : 0

  let maxConsecWins = 0
  let maxConsecLosses = 0
  let curWins = 0
  let curLosses = 0
  for (const p of pnls) {
    if (p > 0) {
      curWins += 1
      curLosses = 0
    } else {
      curLosses += 1
      curWins = 0
    }
    maxConsecWins = Math.max(maxConsecWins, curWins)
    maxConsecLosses = Math.max(maxConsecLosses, curLosses)
  }

  const avgWin = wins.length ? round2(grossProfit / wins.length) : 0
  const avgLoss = losses.length ? round2(grossLoss / losses.length) : 0

  const metrics: BacktestMetrics = {
    netProfit,
    netProfitPct: round2((netProfit / initialCapital) * 100),
    grossProfit,
    grossLoss,
    totalTrades: trades.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    percentProfitable: round2((wins.length / Math.max(1, trades.length)) * 100),
    profitFactor: grossLoss > 0 ? round2(grossProfit / grossLoss) : grossProfit > 0 ? Infinity : 0,
    maxDrawdown: round2(maxDrawdown),
    maxDrawdownPct: round2(maxDrawdownPct),
    avgTrade: round2(netProfit / Math.max(1, trades.length)),
    avgWin,
    avgLoss,
    avgWinLossRatio: avgLoss > 0 ? round2(avgWin / avgLoss) : 0,
    largestWin: round2(Math.max(0, ...pnls)),
    largestLoss: round2(Math.min(0, ...pnls)),
    sharpe,
    maxConsecWins,
    maxConsecLosses,
    commissionPaid: round2(trades.reduce((a, t) => a + (t.commission ?? 0), 0)),
  }

  return {
    meta: {
      strategyName: 'Katana 演示策略',
      symbol,
      interval: '1D',
      from,
      to,
      initialCapital,
      currency: 'USD',
      params: { lookback: 20, atrMult: 2.5, riskPct: 1 },
    },
    trades,
    equityCurve,
    metrics,
  }
}

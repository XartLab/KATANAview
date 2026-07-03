// vectorbt.pro 契约模拟数据 —— 字段命名严格镜像 vbt.pro，未来 FastAPI 服务可直接替换此模块。
import { hashSeed, mulberry32 } from './market-data'

/* ---------- vbt.pro 契约类型 ---------- */

export type VbtStats = {
  start: string
  end: string
  period: string
  start_value: number
  end_value: number
  total_return: number
  benchmark_return: number
  max_gross_exposure: number
  total_fees_paid: number
  max_dd: number
  max_dd_duration: string
  total_trades: number
  total_closed_trades: number
  total_open_trades: number
  open_trade_pnl: number
  win_rate: number
  best_trade: number
  worst_trade: number
  avg_winning_trade: number
  avg_losing_trade: number
  avg_winning_trade_duration: string
  avg_losing_trade_duration: string
  profit_factor: number
  expectancy: number
  sharpe_ratio: number
  calmar_ratio: number
  omega_ratio: number
  sortino_ratio: number
}

export type VbtTradeRecord = {
  id: number
  col: number
  size: number
  entry_idx: number
  entry_price: number
  entry_fees: number
  exit_idx: number
  exit_price: number
  exit_fees: number
  pnl: number
  return: number
  direction: 'Long' | 'Short'
  status: 'Open' | 'Closed'
  entry_time: string
  exit_time: string
}

export type VbtSweepCell = {
  param_x: number
  param_y: number
  total_return: number
  sharpe_ratio: number
  max_dd: number
  win_rate: number
  total_trades: number
}

export type VbtSeriesPoint = { time: string; value: number }

export type VbtBacktest = {
  symbol: string
  fastWindow: number
  slowWindow: number
  stats: VbtStats
  trades: VbtTradeRecord[]
  equity: VbtSeriesPoint[]
  underwater: VbtSeriesPoint[]
}

export type VbtSweepResult = {
  symbol: string
  xName: string
  yName: string
  xValues: number[]
  yValues: number[]
  cells: VbtSweepCell[]
  best: VbtSweepCell
}

function fmtDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

function fmtDuration(days: number): string {
  const d = Math.floor(days)
  const h = Math.round((days - d) * 24)
  return h > 0 ? `${d}d ${h}h` : `${d}d`
}

/* ---------- 回测统计 + 权益曲线 + 成交记录 ---------- */

export function generateVbtBacktest(symbol: string, seed?: string): VbtBacktest {
  const rand = mulberry32(hashSeed(seed ?? symbol + 'vbt'))
  const fastWindow = 5 + Math.floor(rand() * 15) // 5..20
  const slowWindow = fastWindow + 15 + Math.floor(rand() * 30) // fast+15..fast+45

  const periodDays = 365
  const points = 252
  const endDate = new Date()
  endDate.setHours(0, 0, 0, 0)
  const startDate = new Date(endDate)
  startDate.setDate(startDate.getDate() - periodDays)

  const startValue = 100_000
  let equityVal = startValue
  let peak = startValue
  let maxDdPct = 0
  let maxDdDays = 0
  let ddStartIdx = -1

  const equity: VbtSeriesPoint[] = []
  const underwater: VbtSeriesPoint[] = []
  const equityRaw: number[] = []

  // 双均线策略权益曲线：轻微正漂移随机游走 + 偶发趋势段，制造合理的回撤区间
  const drift = 0.00035 + rand() * 0.0004
  const vol = 0.008 + rand() * 0.006
  for (let i = 0; i < points; i++) {
    const t = new Date(startDate)
    t.setDate(t.getDate() + Math.round((i / (points - 1)) * periodDays))
    const shock = (rand() - 0.48) * 2 * vol
    equityVal = Math.max(startValue * 0.5, equityVal * (1 + drift + shock))
    equityRaw.push(equityVal)

    if (equityVal > peak) {
      peak = equityVal
      ddStartIdx = i
    }
    const ddPct = ((peak - equityVal) / peak) * 100
    if (ddPct > maxDdPct) {
      maxDdPct = ddPct
      maxDdDays = ddStartIdx >= 0 ? ((i - ddStartIdx) / points) * periodDays : 0
    }

    const dateStr = fmtDate(t)
    equity.push({ time: dateStr, value: +equityVal.toFixed(2) })
    underwater.push({ time: dateStr, value: +(-ddPct).toFixed(3) })
  }

  const endValue = equityRaw[equityRaw.length - 1]
  const totalReturn = ((endValue - startValue) / startValue) * 100
  const benchmarkReturn = totalReturn * (0.55 + rand() * 0.35)

  // ---------- 成交记录（离散撮合序列，与权益曲线独立但同分布种子） ----------
  const totalClosedTrades = 24 + Math.floor(rand() * 60)
  const winRatePct = 42 + rand() * 24
  const trades: VbtTradeRecord[] = []
  let cumPnl = 0
  const basePrice = 50 + rand() * 400

  for (let i = 0; i < totalClosedTrades; i++) {
    const entryIdx = Math.floor((i / totalClosedTrades) * points)
    const holdBars = 2 + Math.floor(rand() * 18)
    const exitIdx = Math.min(points - 1, entryIdx + holdBars)
    const direction: VbtTradeRecord['direction'] = rand() > 0.4 ? 'Long' : 'Short'
    const isWin = rand() * 100 < winRatePct
    const retPct = isWin ? rand() * 0.06 + 0.005 : -(rand() * 0.045 + 0.004)
    const entryPrice = basePrice * (0.85 + rand() * 0.3)
    const exitPrice = entryPrice * (1 + (direction === 'Long' ? retPct : -retPct))
    const size = 10 + Math.floor(rand() * 90)
    const entryFees = entryPrice * size * 0.0005
    const exitFees = exitPrice * size * 0.0005
    const grossPnl = (exitPrice - entryPrice) * size * (direction === 'Long' ? 1 : -1)
    const pnl = grossPnl - entryFees - exitFees
    cumPnl += pnl

    const entryDate = new Date(startDate)
    entryDate.setDate(entryDate.getDate() + Math.round((entryIdx / (points - 1)) * periodDays))
    const exitDate = new Date(startDate)
    exitDate.setDate(exitDate.getDate() + Math.round((exitIdx / (points - 1)) * periodDays))

    trades.push({
      id: i,
      col: 0,
      size,
      entry_idx: entryIdx,
      entry_price: +entryPrice.toFixed(2),
      entry_fees: +entryFees.toFixed(2),
      exit_idx: exitIdx,
      exit_price: +exitPrice.toFixed(2),
      exit_fees: +exitFees.toFixed(2),
      pnl: +pnl.toFixed(2),
      return: +(retPct * 100).toFixed(2),
      direction,
      status: 'Closed',
      entry_time: fmtDate(entryDate),
      exit_time: fmtDate(exitDate),
    })
  }
  // 追加 1-2 笔持仓中的
  const totalOpenTrades = rand() > 0.4 ? 1 : 2
  let openPnl = 0
  for (let i = 0; i < totalOpenTrades; i++) {
    const entryIdx = points - 1 - Math.floor(rand() * 10)
    const direction: VbtTradeRecord['direction'] = rand() > 0.5 ? 'Long' : 'Short'
    const entryPrice = basePrice * (0.9 + rand() * 0.2)
    const unrealizedPct = (rand() - 0.45) * 0.05
    const size = 10 + Math.floor(rand() * 60)
    const pnl = entryPrice * size * unrealizedPct
    openPnl += pnl
    const entryDate = new Date(startDate)
    entryDate.setDate(entryDate.getDate() + Math.round((entryIdx / (points - 1)) * periodDays))
    trades.push({
      id: totalClosedTrades + i,
      col: 0,
      size,
      entry_idx: entryIdx,
      entry_price: +entryPrice.toFixed(2),
      entry_fees: +(entryPrice * size * 0.0005).toFixed(2),
      exit_idx: -1,
      exit_price: 0,
      exit_fees: 0,
      pnl: +pnl.toFixed(2),
      return: +(unrealizedPct * 100).toFixed(2),
      direction,
      status: 'Open',
      entry_time: fmtDate(entryDate),
      exit_time: '—',
    })
  }

  const closedTrades = trades.filter((t) => t.status === 'Closed')
  const winTrades = closedTrades.filter((t) => t.pnl >= 0)
  const lossTrades = closedTrades.filter((t) => t.pnl < 0)
  const grossWin = winTrades.reduce((a, t) => a + t.pnl, 0)
  const grossLoss = lossTrades.reduce((a, t) => a + t.pnl, 0)
  const avgWinDuration = winTrades.length
    ? winTrades.reduce((a, t) => a + (t.exit_idx - t.entry_idx), 0) / winTrades.length
    : 0
  const avgLossDuration = lossTrades.length
    ? lossTrades.reduce((a, t) => a + (t.exit_idx - t.entry_idx), 0) / lossTrades.length
    : 0
  const barDays = periodDays / points
  const totalFees = trades.reduce((a, t) => a + t.entry_fees + t.exit_fees, 0)
  const expectancy = closedTrades.length ? cumPnl / closedTrades.length : 0

  // 简化风险比率（基于权益日收益序列）
  const dailyRets: number[] = []
  for (let i = 1; i < equityRaw.length; i++) dailyRets.push(equityRaw[i] / equityRaw[i - 1] - 1)
  const meanRet = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length
  const stdRet = Math.sqrt(dailyRets.reduce((a, b) => a + (b - meanRet) ** 2, 0) / dailyRets.length)
  const downside = dailyRets.filter((r) => r < 0)
  const downsideStd = downside.length
    ? Math.sqrt(downside.reduce((a, b) => a + b * b, 0) / downside.length)
    : 0.0001
  const sharpeRatio = stdRet > 0 ? (meanRet / stdRet) * Math.sqrt(252) : 0
  const sortinoRatio = downsideStd > 0 ? (meanRet / downsideStd) * Math.sqrt(252) : 0
  const calmarRatio = maxDdPct > 0 ? (totalReturn / maxDdPct) * (365 / periodDays) : 0
  const gains = dailyRets.filter((r) => r > 0).reduce((a, b) => a + b, 0)
  const losses = Math.abs(dailyRets.filter((r) => r < 0).reduce((a, b) => a + b, 0))
  const omegaRatio = losses > 0 ? gains / losses : gains > 0 ? Infinity : 1

  const stats: VbtStats = {
    start: fmtDate(startDate),
    end: fmtDate(endDate),
    period: `${periodDays} days`,
    start_value: startValue,
    end_value: +endValue.toFixed(2),
    total_return: +totalReturn.toFixed(2),
    benchmark_return: +benchmarkReturn.toFixed(2),
    max_gross_exposure: +(60 + rand() * 40).toFixed(1),
    total_fees_paid: +totalFees.toFixed(2),
    max_dd: +(-maxDdPct).toFixed(2),
    max_dd_duration: fmtDuration(maxDdDays),
    total_trades: trades.length,
    total_closed_trades: closedTrades.length,
    total_open_trades: totalOpenTrades,
    open_trade_pnl: +openPnl.toFixed(2),
    win_rate: closedTrades.length ? +((winTrades.length / closedTrades.length) * 100).toFixed(1) : 0,
    best_trade: closedTrades.length ? +Math.max(...closedTrades.map((t) => t.return)).toFixed(2) : 0,
    worst_trade: closedTrades.length ? +Math.min(...closedTrades.map((t) => t.return)).toFixed(2) : 0,
    avg_winning_trade: winTrades.length ? +(grossWin / winTrades.length).toFixed(2) : 0,
    avg_losing_trade: lossTrades.length ? +(grossLoss / lossTrades.length).toFixed(2) : 0,
    avg_winning_trade_duration: fmtDuration(avgWinDuration * barDays),
    avg_losing_trade_duration: fmtDuration(avgLossDuration * barDays),
    profit_factor: grossLoss !== 0 ? +Math.abs(grossWin / grossLoss).toFixed(2) : grossWin > 0 ? 99.99 : 0,
    expectancy: +expectancy.toFixed(2),
    sharpe_ratio: +sharpeRatio.toFixed(2),
    calmar_ratio: +calmarRatio.toFixed(2),
    omega_ratio: Number.isFinite(omegaRatio) ? +omegaRatio.toFixed(2) : 9.99,
    sortino_ratio: +sortinoRatio.toFixed(2),
  }

  trades.sort((a, b) => a.entry_idx - b.entry_idx)

  return { symbol, fastWindow, slowWindow, stats, trades, equity, underwater }
}

/* ---------- 参数扫描（fast_window × slow_window 热力图） ---------- */

export function generateVbtSweep(
  symbol: string,
  xName = 'fast_window',
  yName = 'slow_window',
): VbtSweepResult {
  const rand = mulberry32(hashSeed(symbol + xName + yName + 'sweep'))

  const xValues: number[] = []
  for (let v = 5; v <= 50; v += 5) xValues.push(v) // 10 步
  const yValues: number[] = []
  for (let v = 20; v <= 200; v += 20) yValues.push(v) // 10 步

  // 选定一个"最优区域"中心，制造平滑的高原状表面
  const bestXIdx = 2 + Math.floor(rand() * (xValues.length - 4))
  const bestYIdx = 2 + Math.floor(rand() * (yValues.length - 4))

  const cells: VbtSweepCell[] = []
  let best: VbtSweepCell | null = null

  for (let xi = 0; xi < xValues.length; xi++) {
    for (let yi = 0; yi < yValues.length; yi++) {
      const paramX = xValues[xi]
      const paramY = yValues[yi]
      if (paramY <= paramX) {
        // slow 必须 > fast；对不合理组合给出低分惩罚而非跳过（保持网格完整）
        cells.push({
          param_x: paramX,
          param_y: paramY,
          total_return: -15 + rand() * 5,
          sharpe_ratio: -1 + rand() * 0.3,
          max_dd: -(25 + rand() * 15),
          win_rate: 30 + rand() * 10,
          total_trades: Math.floor(20 + rand() * 40),
        })
        continue
      }
      const dist = Math.sqrt((xi - bestXIdx) ** 2 + (yi - bestYIdx) ** 2)
      const gaussian = Math.exp(-(dist ** 2) / (2 * 3.2 ** 2))
      const noise = (rand() - 0.5) * 6

      const totalReturn = -10 + gaussian * 55 + noise
      const sharpeRatio = -0.3 + gaussian * 2.6 + (rand() - 0.5) * 0.35
      const maxDd = -(6 + (1 - gaussian) * 22 + rand() * 4)
      const winRate = 38 + gaussian * 24 + (rand() - 0.5) * 5
      const totalTrades = Math.floor(15 + (1 - gaussian) * 50 + rand() * 15)

      const cell: VbtSweepCell = {
        param_x: paramX,
        param_y: paramY,
        total_return: +totalReturn.toFixed(2),
        sharpe_ratio: +sharpeRatio.toFixed(2),
        max_dd: +maxDd.toFixed(2),
        win_rate: +winRate.toFixed(1),
        total_trades: totalTrades,
      }
      cells.push(cell)
      if (!best || cell.sharpe_ratio > best.sharpe_ratio) best = cell
    }
  }

  return { symbol, xName, yName, xValues, yValues, cells, best: best! }
}

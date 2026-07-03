// 交易日志模拟数据（ATAS「统计数据」页风格）
// 单一交易集合 → 派生日历 / 汇总统计 / 资金曲线 / 高级指标 / 品种业绩，保证互相一致。
import { hashSeed, mulberry32, INITIAL_QUOTES } from './market-data'

export type JournalTrade = {
  id: string
  date: string // YYYY-MM-DD
  symbol: string
  side: 'long' | 'short'
  pnl: number
  commission: number
  durationMin: number
}

export type JournalDay = {
  date: string // YYYY-MM-DD
  pnl: number
  trades: number
}

export type JournalStats = {
  netPnl: number
  wins: number
  losses: number
  winRate: number
  profitFactor: number
  avgWin: number
  avgLoss: number
  maxDrawdown: number
  bestTrade: number
  worstTrade: number
  winDays: number
  totalDays: number
  totalCommission: number
  sharpe: number
  avgTradesPerDay: number
  avgDurationMin: number
  maxWinStreak: number
  maxLossStreak: number
}

export type JournalEquityPoint = { date: string; equity: number; dailyPnl: number }

export type JournalSymbolPnl = { symbol: string; pnl: number }

export type JournalResult = {
  trades: JournalTrade[]
  days: JournalDay[]
  equityCurve: JournalEquityPoint[]
  stats: JournalStats
  bySymbol: JournalSymbolPnl[]
}

const DAYS_BACK = 90

function fmtDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

// 固定种子，跨渲染 / SSR 一致
export function generateJournal(seed = 'journal-default'): JournalResult {
  const rand = mulberry32(hashSeed(seed))
  const symbols = INITIAL_QUOTES.map((q) => q.symbol)

  const trades: JournalTrade[] = []
  const days: JournalDay[] = []

  // 从今天往回推 DAYS_BACK 天（跳过周末，贴近真实交易日历）
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const dayDates: Date[] = []
  const cursor = new Date(today)
  while (dayDates.length < DAYS_BACK) {
    const dow = cursor.getDay()
    if (dow !== 0 && dow !== 6) dayDates.push(new Date(cursor))
    cursor.setDate(cursor.getDate() - 1)
  }
  dayDates.reverse()

  let equity = 0
  let tradeSeq = 0

  for (const d of dayDates) {
    const dateStr = fmtDate(d)
    // 交易次数 0-8（略偏正态，多数日子 1-4 笔）
    const nTrades = Math.floor(rand() * rand() * 9)
    let dayPnl = 0

    for (let i = 0; i < nTrades; i++) {
      const symbol = symbols[Math.floor(rand() * symbols.length)]
      const side: JournalTrade['side'] = rand() > 0.48 ? 'long' : 'short'
      // 胜率约 54%，赢面略大于亏面（正期望策略）
      const isWin = rand() < 0.54
      const magnitude = 40 + rand() * 460
      const pnl = isWin ? magnitude : -magnitude * (0.75 + rand() * 0.5)
      const commission = 1.5 + rand() * 4
      const durationMin = Math.round(3 + rand() * rand() * 240)

      tradeSeq++
      trades.push({
        id: `jt-${tradeSeq}`,
        date: dateStr,
        symbol,
        side,
        pnl: +pnl.toFixed(2),
        commission: +commission.toFixed(2),
        durationMin,
      })
      dayPnl += pnl - commission
    }

    days.push({ date: dateStr, pnl: +dayPnl.toFixed(2), trades: nTrades })
    equity += dayPnl
  }

  // ---------- 汇总统计（全部从 trades / days 派生，保证一致） ----------
  const winTrades = trades.filter((t) => t.pnl >= 0)
  const lossTrades = trades.filter((t) => t.pnl < 0)
  const grossWin = winTrades.reduce((a, t) => a + t.pnl, 0)
  const grossLoss = lossTrades.reduce((a, t) => a + t.pnl, 0) // 负数
  const netPnl = trades.reduce((a, t) => a + t.pnl - t.commission, 0)
  const totalCommission = trades.reduce((a, t) => a + t.commission, 0)

  const winRate = trades.length > 0 ? (winTrades.length / trades.length) * 100 : 0
  const profitFactor = grossLoss !== 0 ? Math.abs(grossWin / grossLoss) : grossWin > 0 ? Infinity : 0
  const avgWin = winTrades.length > 0 ? grossWin / winTrades.length : 0
  const avgLoss = lossTrades.length > 0 ? grossLoss / lossTrades.length : 0
  const bestTrade = trades.reduce((m, t) => Math.max(m, t.pnl), 0)
  const worstTrade = trades.reduce((m, t) => Math.min(m, t.pnl), 0)
  const winDays = days.filter((d) => d.pnl > 0).length

  // 资金曲线 + 最大回撤
  const equityCurve: JournalEquityPoint[] = []
  let running = 0
  let peak = 0
  let maxDd = 0
  for (const d of days) {
    running += d.pnl
    peak = Math.max(peak, running)
    maxDd = Math.max(maxDd, peak - running)
    equityCurve.push({ date: d.date, equity: +running.toFixed(2), dailyPnl: d.pnl })
  }

  // 夏普（简化：日盈亏均值/标准差 * sqrt(252)，仅含有交易的天）
  const activeDayPnls = days.filter((d) => d.trades > 0).map((d) => d.pnl)
  const meanDay = activeDayPnls.length > 0 ? activeDayPnls.reduce((a, b) => a + b, 0) / activeDayPnls.length : 0
  const varDay =
    activeDayPnls.length > 1
      ? activeDayPnls.reduce((a, b) => a + (b - meanDay) ** 2, 0) / (activeDayPnls.length - 1)
      : 0
  const stdDay = Math.sqrt(varDay)
  const sharpe = stdDay > 0 ? (meanDay / stdDay) * Math.sqrt(252) : 0

  const activeDays = days.filter((d) => d.trades > 0).length
  const avgTradesPerDay = activeDays > 0 ? trades.length / activeDays : 0
  const avgDurationMin = trades.length > 0 ? trades.reduce((a, t) => a + t.durationMin, 0) / trades.length : 0

  // 最大连续盈利/亏损（按交易顺序，而非按天）
  let curWinStreak = 0
  let curLossStreak = 0
  let maxWinStreak = 0
  let maxLossStreak = 0
  for (const t of trades) {
    if (t.pnl >= 0) {
      curWinStreak++
      curLossStreak = 0
    } else {
      curLossStreak++
      curWinStreak = 0
    }
    maxWinStreak = Math.max(maxWinStreak, curWinStreak)
    maxLossStreak = Math.max(maxLossStreak, curLossStreak)
  }

  const stats: JournalStats = {
    netPnl: +netPnl.toFixed(2),
    wins: winTrades.length,
    losses: lossTrades.length,
    winRate: +winRate.toFixed(1),
    profitFactor: Number.isFinite(profitFactor) ? +profitFactor.toFixed(2) : 0,
    avgWin: +avgWin.toFixed(2),
    avgLoss: +avgLoss.toFixed(2),
    maxDrawdown: +maxDd.toFixed(2),
    bestTrade: +bestTrade.toFixed(2),
    worstTrade: +worstTrade.toFixed(2),
    winDays,
    totalDays: activeDays,
    totalCommission: +totalCommission.toFixed(2),
    sharpe: +sharpe.toFixed(2),
    avgTradesPerDay: +avgTradesPerDay.toFixed(1),
    avgDurationMin: Math.round(avgDurationMin),
    maxWinStreak,
    maxLossStreak,
  }

  // 品种业绩
  const bySymbolMap = new Map<string, number>()
  for (const t of trades) {
    bySymbolMap.set(t.symbol, (bySymbolMap.get(t.symbol) ?? 0) + t.pnl - t.commission)
  }
  const bySymbol: JournalSymbolPnl[] = symbols
    .map((symbol) => ({ symbol, pnl: +(bySymbolMap.get(symbol) ?? 0).toFixed(2) }))
    .filter((r) => bySymbolMap.has(r.symbol))
    .sort((a, b) => b.pnl - a.pnl)

  return { trades, days, equityCurve, stats, bySymbol }
}

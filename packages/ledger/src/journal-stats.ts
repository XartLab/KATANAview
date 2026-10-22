// SPDX-License-Identifier: AGPL-3.0-only
import { dayKey, daysInMonth, type Clock } from './journal-clock.ts'
import type { JournalRow } from './journal.ts'
import { canon, dec, ZERO, type Dec } from './num.ts'
import type { Money } from './types.ts'

// 交易日志的统计（#238）。输入是已经过滤好的 JournalRow（每笔开平仓一行），输出的金额是十进制字符串、比率是 JS 数字
// （决策记录 0014：记账用十进制，统计比率才转数字）。不同币种的盈亏分开算、不换算：先 byCurrency 分组，再对每组算。
//
// 指标口径（参照 quantstats、empyrical 的指标定义与 TradingView 策略报告的口径，只参考定义，没有抄代码；
// 2026-10-11 这次会话读不到这几处的网页，凭文档记忆写成，每条后面的「待核对」要在能读网页时对一遍）：
// - 一笔 = 一行（一次平仓对一次开仓的一段，TradingView 的 closed trades 也是按开仓单拆开平仓的）。
//   净盈亏 = 毛盈亏 − 这一段的手续费（同币种的；别的币种的手续费单列，不折算）。TradingView 的每笔盈亏是含手续费的（待核对）。
//   缺开仓数据的行（missingOpen）没有盈亏，不进笔数和任何统计，只数个数提示。
// - 盈利 = 净盈亏 > 0，亏损 = < 0，等于 0 的算平局：进总笔数、不算盈利也不算亏损。
// - 胜率 = 盈利笔数 ÷ 总笔数（TradingView 的 Percent profitable；quantstats 的 win_rate 是按周期收益算的，这里按笔）。
// - 盈亏比（Profit factor）= 盈利笔的净盈亏合计 ÷ 亏损笔的净盈亏合计的绝对值（TradingView、quantstats 的 profit_factor 同义）。
//   没有亏损笔而有盈利时是无穷大（Infinity，界面写 ∞），没有盈利也没有亏损时是 null。
// - 平均盈 / 平均亏 = 盈利（亏损）笔净盈亏的平均；平均盈亏比 = 平均盈 ÷ |平均亏|（Payoff ratio，quantstats 的 payoff_ratio）。
// - 最大回撤：已平盈亏的权益曲线（每笔平仓后累计净盈亏，起点 0，按平仓时间排）上从高点到之后低点的最大跌幅，金额。
//   只含已平，不含浮动（台账没有行情）；没有入金 / 本金时算不出百分比，所以只给金额（quantstats、empyrical 的 max_drawdown 是按
//   累计收益率算的百分比，这里没有收益率）。
// - 恢复系数 = 净盈亏 ÷ 最大回撤（quantstats 的 recovery_factor；TradingView 没有）。没有回撤时是 null。
// - 夏普：日盈亏序列（平仓日 = 本地日历的天；只含有平仓的交易日）的 平均 ÷ 样本标准差（n−1）× √年化天数，无风险利率 0。
//   quantstats 的 sharpe、empyrical 的 sharpe_ratio 是对日收益率算的；这里没有本金，收益率算不出，用日盈亏金额代替，比值同样
//   不带量纲，但跟「本金多少」无关；年化天数默认 252（加密货币全年交易可设 365），在面板设置里改。少于 2 个交易日或标准差为 0 时是 null。
// - 连赢 / 连亏：按平仓时间排，连续盈利（亏损）笔数的最大值，平局断开两边（quantstats 的 consecutive_wins / losses）。
// - 平均持仓时长 = 有开仓时间的行的 平仓时间 − 开仓时间 的平均；均价法的行没有真实的开仓时间，不算进去。
// - 日均盈亏 = 净盈亏 ÷ 交易日数；盈利天数 = 日盈亏 > 0 的天数；日均笔数 = 笔数 ÷ 交易日数。
// - 活跃周期（天）= 第一个到最后一个交易日之间的日历天数（含两头）；交易日数 = 有平仓的天数。
// - 按小时 / 按星期：用平仓时间的本地小时和星期（星期一在前）。

export type RowResult = {
  row: JournalRow
  net: Dec
  fee: Dec
  gross: Dec
}

/** 有盈亏的行（缺开仓数据的排除）：净盈亏 = 毛盈亏 − 同币种手续费。 */
export function resultOf(row: JournalRow): RowResult | null {
  if (row.pnl === null) return null
  const gross = dec(row.pnl)
  const fee = row.fees.filter((f) => f.currency === row.pnlCurrency).reduce((sum, f) => sum.plus(dec(f.amount)), ZERO)
  return { row, net: gross.minus(fee), fee, gross }
}

const sum = (values: readonly Dec[]): Dec => values.reduce((total, value) => total.plus(value), ZERO)
const mean = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0) / values.length

export type DayStat = { day: string; net: Dec; trades: number; wins: number }
export type HourStat = { hour: number; net: Dec; trades: number }
export type WeekdayStat = { weekday: number; net: Dec; trades: number }
export type SymbolStat = {
  instrument: string
  net: Dec
  trades: number
  notional: Dec
  notionalCurrency: string
}
export type CurvePoint = { time: number; day: string; equity: Dec }

export type JournalStats = {
  currency: string
  /** 有盈亏的笔数（缺开仓数据的不算）。 */
  trades: number
  wins: number
  losses: number
  breakeven: number
  /** 缺开仓数据、没进统计的行数。 */
  incomplete: number
  netPnl: Dec
  grossProfit: Dec
  /** 亏损笔净盈亏合计的绝对值。 */
  grossLoss: Dec
  winRate: number | null
  profitFactor: number | null
  avgWin: Dec | null
  /** 负数。 */
  avgLoss: Dec | null
  payoffRatio: number | null
  best: Dec | null
  worst: Dec | null
  maxDrawdown: Dec
  recoveryFactor: number | null
  sharpe: number | null
  maxConsecWins: number
  maxConsecLosses: number
  /** 手续费合计（只含有盈亏的行），按币种。 */
  fees: Money[]
  activeDays: number
  /** 第一个到最后一个交易日之间的日历天数（含两头）。 */
  activityPeriodDays: number
  lastTradeDay: string | null
  avgDailyPnl: Dec | null
  winningDays: number
  avgTradesPerDay: number | null
  avgHoldMs: number | null
  /** 每笔平仓后的累计净盈亏（起点 0 不在里面）。 */
  curve: CurvePoint[]
  /** 每个交易日收盘后的累计净盈亏，画绩效曲线用。 */
  dailyCurve: CurvePoint[]
  days: DayStat[]
  byHour: HourStat[]
  byWeekday: WeekdayStat[]
  bySymbol: SymbolStat[]
}

export type StatsOptions = {
  clock: Clock
  /** 夏普的年化天数，默认 252。 */
  annualDays?: number
}

function longestRun(results: readonly RowResult[], wanted: (net: Dec) => boolean): number {
  let best = 0
  let run = 0
  for (const result of results) {
    run = wanted(result.net) ? run + 1 : 0
    best = Math.max(best, run)
  }
  return best
}

const byCloseOrder = (a: RowResult, b: RowResult) =>
  a.row.closeTime - b.row.closeTime || (a.row.key < b.row.key ? -1 : a.row.key > b.row.key ? 1 : 0)

/** 对同一币种的一组行算全部统计。rows 里的 pnlCurrency 应当一致（byCurrency 分好组再传）。 */
export function computeStats(currency: string, rows: readonly JournalRow[], options: StatsOptions): JournalStats {
  const { clock } = options
  const annual = options.annualDays ?? 252
  const results = rows.flatMap((row) => {
    const result = resultOf(row)
    return result ? [result] : []
  })
  results.sort(byCloseOrder)
  const incomplete = rows.length - results.length
  const wins = results.filter((r) => r.net.gt(0))
  const losses = results.filter((r) => r.net.lt(0))
  const grossProfit = sum(wins.map((r) => r.net))
  const grossLoss = sum(losses.map((r) => r.net)).abs()
  const netPnl = sum(results.map((r) => r.net))

  // 权益曲线与回撤
  let equity = ZERO
  let peak = ZERO
  let maxDrawdown = ZERO
  const curve: CurvePoint[] = []
  for (const result of results) {
    equity = equity.plus(result.net)
    if (equity.gt(peak)) peak = equity
    const drawdown = peak.minus(equity)
    if (drawdown.gt(maxDrawdown)) maxDrawdown = drawdown
    const parts = clock.parts(result.row.closeTime)
    curve.push({ time: result.row.closeTime, day: dayKey(parts), equity })
  }

  // 按天、小时、星期、品种
  const days = new Map<string, DayStat>()
  const hours: HourStat[] = Array.from({ length: 24 }, (_, hour) => ({ hour, net: ZERO, trades: 0 }))
  const weekdays: WeekdayStat[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, net: ZERO, trades: 0 }))
  const symbols = new Map<string, SymbolStat>()
  for (const result of results) {
    const parts = clock.parts(result.row.closeTime)
    const key = dayKey(parts)
    const day = days.get(key) ?? { day: key, net: ZERO, trades: 0, wins: 0 }
    day.net = day.net.plus(result.net)
    day.trades += 1
    if (result.net.gt(0)) day.wins += 1
    days.set(key, day)
    hours[parts.hour].net = hours[parts.hour].net.plus(result.net)
    hours[parts.hour].trades += 1
    weekdays[parts.weekday].net = weekdays[parts.weekday].net.plus(result.net)
    weekdays[parts.weekday].trades += 1
    const symbol = symbols.get(result.row.instrument) ?? {
      instrument: result.row.instrument,
      net: ZERO,
      trades: 0,
      notional: ZERO,
      notionalCurrency: result.row.notionalCurrency,
    }
    symbol.net = symbol.net.plus(result.net)
    symbol.trades += 1
    symbol.notional = symbol.notional.plus(dec(result.row.notional))
    symbols.set(result.row.instrument, symbol)
  }
  const dayList = [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
  let running = ZERO
  const dailyCurve: CurvePoint[] = dayList.map((day) => {
    running = running.plus(day.net)
    const [year, month, date] = day.day.split('-').map(Number)
    return { time: clock.midnight(year, month, date), day: day.day, equity: running }
  })

  const dailyNet = dayList.map((day) => day.net.toNumber())
  let sharpe: number | null = null
  if (dailyNet.length >= 2) {
    const average = mean(dailyNet)
    const variance = dailyNet.reduce((total, value) => total + (value - average) ** 2, 0) / (dailyNet.length - 1)
    const deviation = Math.sqrt(variance)
    if (deviation > 0) sharpe = (average / deviation) * Math.sqrt(annual)
  }

  const feeBag = new Map<string, Dec>()
  for (const result of results)
    for (const fee of result.row.fees)
      feeBag.set(fee.currency, (feeBag.get(fee.currency) ?? ZERO).plus(dec(fee.amount)))
  const holds = results.flatMap((r) =>
    r.row.openTime !== null && !r.row.flags.includes('averaged') ? [r.row.closeTime - r.row.openTime] : [],
  )

  const first = dayList[0]
  const last = dayList[dayList.length - 1]
  const spanDays = (() => {
    if (!first || !last) return 0
    const [fy, fm, fd] = first.day.split('-').map(Number)
    const [ly, lm, ld] = last.day.split('-').map(Number)
    return Math.round((Date.UTC(ly, lm - 1, ld) - Date.UTC(fy, fm - 1, fd)) / 86_400_000) + 1
  })()

  return {
    currency,
    trades: results.length,
    wins: wins.length,
    losses: losses.length,
    breakeven: results.length - wins.length - losses.length,
    incomplete,
    netPnl,
    grossProfit,
    grossLoss,
    winRate: results.length ? wins.length / results.length : null,
    profitFactor: grossLoss.gt(0)
      ? grossProfit.div(grossLoss).toNumber()
      : grossProfit.gt(0)
        ? Number.POSITIVE_INFINITY
        : null,
    avgWin: wins.length ? grossProfit.div(wins.length) : null,
    avgLoss: losses.length ? grossLoss.div(losses.length).negated() : null,
    payoffRatio:
      wins.length && losses.length ? grossProfit.div(wins.length).div(grossLoss.div(losses.length)).toNumber() : null,
    best: results.length ? results.reduce((top, r) => (r.net.gt(top) ? r.net : top), results[0].net) : null,
    worst: results.length ? results.reduce((low, r) => (r.net.lt(low) ? r.net : low), results[0].net) : null,
    maxDrawdown,
    recoveryFactor: maxDrawdown.gt(0) ? netPnl.div(maxDrawdown).toNumber() : null,
    sharpe,
    maxConsecWins: longestRun(results, (net) => net.gt(0)),
    maxConsecLosses: longestRun(results, (net) => net.lt(0)),
    fees: [...feeBag]
      .filter(([, amount]) => !amount.isZero())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([c, amount]) => ({ currency: c, amount: canon(amount) })),
    activeDays: dayList.length,
    activityPeriodDays: spanDays,
    lastTradeDay: last?.day ?? null,
    avgDailyPnl: dayList.length ? netPnl.div(dayList.length) : null,
    winningDays: dayList.filter((d) => d.net.gt(0)).length,
    avgTradesPerDay: dayList.length ? results.length / dayList.length : null,
    avgHoldMs: holds.length ? mean(holds) : null,
    curve,
    dailyCurve,
    days: dayList,
    byHour: hours,
    byWeekday: weekdays,
    bySymbol: [...symbols.values()].sort((a, b) => b.net.comparedTo(a.net) || (a.instrument < b.instrument ? -1 : 1)),
  }
}

/** 按盈亏币种分组；每组一份统计。币种按行数多的在前。 */
export function statsByCurrency(rows: readonly JournalRow[], options: StatsOptions): JournalStats[] {
  const groups = new Map<string, JournalRow[]>()
  for (const row of rows) {
    const list = groups.get(row.pnlCurrency) ?? []
    list.push(row)
    groups.set(row.pnlCurrency, list)
  }
  return [...groups]
    .sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))
    .map(([currency, list]) => computeStats(currency, list, options))
}

// ---- 交易日历 ----

export type CalendarDay = {
  day: string
  /** 几号。 */
  date: number
  inMonth: boolean
  net: Dec | null
  trades: number
}
export type CalendarWeek = {
  /** 这个月的第几周（从 1 数，星期一起算）。 */
  index: number
  days: CalendarDay[]
  net: Dec
  /** 这一周里有交易的天数。 */
  activeDays: number
}

/** 某月的月历（星期一在前），每周带周汇总；只算本月的日子，月外的格子是灰的占位。 */
export function calendarMonth(
  stats: Pick<JournalStats, 'days'>,
  year: number,
  month: number,
  clock: Clock,
): CalendarWeek[] {
  const byDay = new Map(stats.days.map((d) => [d.day, d]))
  const firstParts = clock.parts(clock.midnight(year, month, 1))
  const lead = firstParts.weekday
  const total = daysInMonth(year, month)
  const weeks: CalendarWeek[] = []
  const rowsCount = Math.ceil((lead + total) / 7)
  for (let w = 0; w < rowsCount; w += 1) {
    const days: CalendarDay[] = []
    let net = ZERO
    let active = 0
    for (let d = 0; d < 7; d += 1) {
      const parts = clock.parts(clock.midnight(year, month, 1 - lead + w * 7 + d))
      const key = dayKey(parts)
      const inMonth = parts.year === year && parts.month === month
      const stat = inMonth ? byDay.get(key) : undefined
      if (stat) {
        net = net.plus(stat.net)
        active += 1
      }
      days.push({ day: key, date: parts.day, inMonth, net: stat?.net ?? null, trades: stat?.trades ?? 0 })
    }
    weeks.push({ index: w + 1, days, net, activeDays: active })
  }
  return weeks
}

// ---- 剧本 ----

/** 每个剧本的统计（剧本页用）：对属于它的行单独算一份。 */
export function statsByPlaybook(
  rows: readonly JournalRow[],
  currency: string,
  options: StatsOptions,
): Map<string | null, JournalStats> {
  const groups = new Map<string | null, JournalRow[]>()
  for (const row of rows) {
    if (row.pnlCurrency !== currency) continue
    const list = groups.get(row.playbookId) ?? []
    list.push(row)
    groups.set(row.playbookId, list)
  }
  return new Map([...groups].map(([id, list]) => [id, computeStats(currency, list, options)]))
}

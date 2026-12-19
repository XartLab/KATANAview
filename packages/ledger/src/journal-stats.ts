// SPDX-License-Identifier: AGPL-3.0-only
import { dayKey, daysInMonth, type Clock } from './journal-clock.ts'
import type { JournalRow } from './journal.ts'
import { canon, dec, ZERO, type Dec } from './num.ts'
import type { Trip } from './trips.ts'
import type { Money } from './types.ts'
import { at } from './at.ts'

// 交易日志的统计（#238）。输入是已经过滤好的一笔笔交易（StatTrip，来自 trips.ts 的 Trip：空仓到空仓；决策记录 0027、#579），
// 输出的金额是十进制字符串、比率是 JS 数字（决策记录 0014：记账用十进制，统计比率才转数字）。不同币种的盈亏分开算、不换算：
// 先 byCurrency 分组，再对每组算。
//
// 指标口径（参照 quantstats、empyrical 的指标定义与 TradingView 策略报告的口径，只参考定义，没有抄代码；
// 2026-10-11 这次会话读不到这几处的网页，凭文档记忆写成，每条后面的「待核对」要在能读网页时对一遍）：
// - 一笔 = 一笔交易：从空仓开始、回到空仓结束，中途加仓、减仓、分几次平都在这一笔里（用户 2026-10-18 定，#579）。
//   此前一笔 = 一行（一次平仓对一次开仓的一段），分批平的一笔会被数成好几笔。
//   只算已平的笔（status: 'closed'）：进行中的一笔盈亏只含已平的那一段，不进笔数、胜率，也不进任何统计；
//   计入时间是平仓（回到空仓）的那一刻。口径与「交易」页按错误类型的统计一致（src/panels/journal/mistake-stats.ts）。
//   净盈亏 = 毛盈亏 − 这一笔的手续费（同币种的；别的币种的手续费单列，不折算）。TradingView 的每笔盈亏是含手续费的（待核对）。
//   平的比持仓多的那一段缺开仓数据，不算盈亏：这一笔照常算（盈亏只含配得上的那一段），incomplete 数这样的笔。
// - 盈利 = 净盈亏 > 0，亏损 = < 0，等于 0 的算平局：进总笔数、不算盈利也不算亏损。
// - 胜率 = 盈利笔数 ÷ 总笔数（TradingView 的 Percent profitable；quantstats 的 win_rate 是按周期收益算的，这里按笔）。
// - 盈亏比（Profit factor）= 盈利笔的净盈亏合计 ÷ 亏损笔的净盈亏合计的绝对值（TradingView、quantstats 的 profit_factor 同义）。
//   没有亏损笔而有盈利时是无穷大（Infinity，界面写 ∞），没有盈利也没有亏损时是 null。
// - 平均盈 / 平均亏 = 盈利（亏损）笔净盈亏的平均；平均盈亏比 = 平均盈 ÷ |平均亏|（Payoff ratio，quantstats 的 payoff_ratio）。
// - 期望值 = 净盈亏 ÷ 总笔数，每笔平均赚多少（TradingView 账户管理器 Analytics 页的 Expectancy；2026-12-17 截图里 −31,413.40 ÷ 20 = −1,570.67，
//   跟它对得上；等价于 胜率 × 平均盈 + 败率 × 平均亏，平局笔算 0）。
// - 最大回撤：已平盈亏的权益曲线（每笔平仓后累计净盈亏，起点 0，按平仓时间排）上从高点到之后低点的最大跌幅，金额。
//   只含已平，不含浮动（台账没有行情）；没有入金 / 本金时算不出百分比，所以只给金额（quantstats、empyrical 的 max_drawdown 是按
//   累计收益率算的百分比，这里没有收益率）。
// - 恢复系数 = 净盈亏 ÷ 最大回撤（quantstats 的 recovery_factor；TradingView 没有）。没有回撤时是 null。
// - 夏普：日盈亏序列（平仓日 = 本地日历的天；只含有平仓的交易日）的 平均 ÷ 样本标准差（n−1）× √年化天数，无风险利率 0。
//   quantstats 的 sharpe、empyrical 的 sharpe_ratio 是对日收益率算的；这里没有本金，收益率算不出，用日盈亏金额代替，比值同样
//   不带量纲，但跟「本金多少」无关；年化天数默认 252（加密货币全年交易可设 365），在面板设置里改。少于 2 个交易日或标准差为 0 时是 null。
// - 连赢 / 连亏：按平仓时间排，连续盈利（亏损）笔数的最大值，平局断开两边（quantstats 的 consecutive_wins / losses）。
// - 平均持仓时长 = 一笔从第一次开仓到回到空仓的时长的平均；从期初持仓开始的笔（开仓时间是对账单的时间，不是真实成交）不算进去。
// - 日均盈亏 = 净盈亏 ÷ 交易日数；盈利天数 = 日盈亏 > 0 的天数；日均笔数 = 笔数 ÷ 交易日数。
// - 活跃周期（天）= 第一个到最后一个交易日之间的日历天数（含两头）；交易日数 = 有平仓的天数。
// - 按小时 / 按星期：用平仓时间的本地小时和星期（星期一在前）。

export type RowResult = {
  row: JournalRow
  net: Dec
  fee: Dec
  gross: Dec
}

/** 有盈亏的行（缺开仓数据的排除）：净盈亏 = 毛盈亏 − 同币种手续费。日志页、风控的逐行读数用它；统计按一笔算，见 tripResultOf。 */
export function resultOf(row: JournalRow): RowResult | null {
  if (row.pnl === null) return null
  const gross = dec(row.pnl)
  const fee = row.fees.filter((f) => f.currency === row.pnlCurrency).reduce((sum, f) => sum.plus(dec(f.amount)), ZERO)
  return { row, net: gross.minus(fee), fee, gross }
}

/**
 * 统计的输入：一笔交易里统计要用的那几项。Trip 经 statTripOf 得到；「交易」页的行（trips-view 的 TripRow）也满足它，
 * 所以日志统计与回放报告喂给 computeStats 的是同一种东西。
 */
export type StatTrip = {
  id: string
  instrument: string
  direction: 'long' | 'short'
  status: 'open' | 'closed'
  /** 回到空仓的那一刻；进行中的是 null。 */
  closeTime: number | null
  /** 持仓时长（毫秒）；进行中的是 null。 */
  holdMs: number | null
  /** 毛盈亏（进行中的只含已平的部分），币种见 pnlCurrency。 */
  pnl: string
  pnlCurrency: string
  fees: Money[]
  notional: string
  notionalCurrency: string
  /** 平的比持仓多，多出的部分没有开仓数据。 */
  missingOpen: boolean
  /** 从期初持仓开始：开仓时间不是真实成交的时间。 */
  fromOpening: boolean
  /** 统计里归到哪个剧本；没有是 null。谁优先由调用方定（日志面板：复盘里挂的优先，否则最后一次平仓成交上挂的）。 */
  playbookId: string | null
}

export function statTripOf(trip: Trip, playbookId: string | null = null): StatTrip {
  return {
    id: trip.id,
    instrument: trip.instrument,
    direction: trip.direction,
    status: trip.status,
    closeTime: trip.closeTime,
    holdMs: trip.holdMs,
    pnl: trip.pnl,
    pnlCurrency: trip.pnlCurrency,
    fees: trip.fees,
    notional: trip.notional,
    notionalCurrency: trip.notionalCurrency,
    missingOpen: trip.flags.includes('missingOpen'),
    fromOpening: trip.flags.includes('fromOpening'),
    playbookId,
  }
}

export type TripResult = {
  trip: StatTrip
  /** 回到空仓的时刻（已平的才有结果，所以一定有）。 */
  closeTime: number
  net: Dec
  fee: Dec
  gross: Dec
}

/** 一笔已平交易的结果：净盈亏 = 毛盈亏 − 同币种手续费（同 resultOf）；进行中的没有结果。 */
export function tripResultOf(trip: StatTrip): TripResult | null {
  if (trip.status !== 'closed' || trip.closeTime === null) return null
  const gross = dec(trip.pnl)
  const fee = trip.fees
    .filter((f) => f.currency === trip.pnlCurrency)
    .reduce((total, f) => total.plus(dec(f.amount)), ZERO)
  return { trip, closeTime: trip.closeTime, net: gross.minus(fee), fee, gross }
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
  /** 已平的笔数（进行中的不算）。 */
  trades: number
  wins: number
  losses: number
  breakeven: number
  /** 已平的笔里含缺开仓数据那一段的笔数（这一段没有盈亏，笔本身照算）。 */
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
  /** 每笔平均净盈亏；没有已平的笔是 null。 */
  expectancy: Dec | null
  best: Dec | null
  worst: Dec | null
  maxDrawdown: Dec
  recoveryFactor: number | null
  sharpe: number | null
  maxConsecWins: number
  maxConsecLosses: number
  /** 已平的笔的手续费合计，按币种。 */
  fees: Money[]
  activeDays: number
  /** 第一个到最后一个交易日之间的日历天数（含两头）。 */
  activityPeriodDays: number
  lastTradeDay: string | null
  avgDailyPnl: Dec | null
  winningDays: number
  avgTradesPerDay: number | null
  avgHoldMs: number | null
  /** 每笔平仓（回到空仓）后的累计净盈亏（起点 0 不在里面）。 */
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

function longestRun(results: readonly TripResult[], wanted: (net: Dec) => boolean): number {
  let best = 0
  let run = 0
  for (const result of results) {
    run = wanted(result.net) ? run + 1 : 0
    best = Math.max(best, run)
  }
  return best
}

const byCloseOrder = (a: TripResult, b: TripResult) =>
  a.closeTime - b.closeTime || (a.trip.id < b.trip.id ? -1 : a.trip.id > b.trip.id ? 1 : 0)

/** 对同一币种的一组交易算全部统计。trips 里的 pnlCurrency 应当一致（byCurrency 分好组再传）；进行中的笔自动略过。 */
export function computeStats(currency: string, trips: readonly StatTrip[], options: StatsOptions): JournalStats {
  const { clock } = options
  const annual = options.annualDays ?? 252
  const results = trips.flatMap((trip) => {
    const result = tripResultOf(trip)
    return result ? [result] : []
  })
  results.sort(byCloseOrder)
  const incomplete = results.filter((r) => r.trip.missingOpen).length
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
    const parts = clock.parts(result.closeTime)
    curve.push({ time: result.closeTime, day: dayKey(parts), equity })
  }

  // 按天、小时、星期、品种
  const days = new Map<string, DayStat>()
  const hours: HourStat[] = Array.from({ length: 24 }, (_, hour) => ({ hour, net: ZERO, trades: 0 }))
  const weekdays: WeekdayStat[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, net: ZERO, trades: 0 }))
  const symbols = new Map<string, SymbolStat>()
  for (const result of results) {
    const parts = clock.parts(result.closeTime)
    const key = dayKey(parts)
    const day = days.get(key) ?? { day: key, net: ZERO, trades: 0, wins: 0 }
    day.net = day.net.plus(result.net)
    day.trades += 1
    if (result.net.gt(0)) day.wins += 1
    days.set(key, day)
    at(hours, parts.hour).net = at(hours, parts.hour).net.plus(result.net)
    at(hours, parts.hour).trades += 1
    at(weekdays, parts.weekday).net = at(weekdays, parts.weekday).net.plus(result.net)
    at(weekdays, parts.weekday).trades += 1
    const symbol = symbols.get(result.trip.instrument) ?? {
      instrument: result.trip.instrument,
      net: ZERO,
      trades: 0,
      notional: ZERO,
      notionalCurrency: result.trip.notionalCurrency,
    }
    symbol.net = symbol.net.plus(result.net)
    symbol.trades += 1
    symbol.notional = symbol.notional.plus(dec(result.trip.notional))
    symbols.set(result.trip.instrument, symbol)
  }
  const dayList = [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
  let running = ZERO
  const dailyCurve: CurvePoint[] = dayList.map((day) => {
    running = running.plus(day.net)
    const [year, month, date] = dayParts(day.day)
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
    for (const fee of result.trip.fees)
      feeBag.set(fee.currency, (feeBag.get(fee.currency) ?? ZERO).plus(dec(fee.amount)))
  const holds = results.flatMap((r) => (r.trip.holdMs !== null && !r.trip.fromOpening ? [r.trip.holdMs] : []))

  const first = dayList[0]
  const last = dayList[dayList.length - 1]
  const spanDays = (() => {
    if (!first || !last) return 0
    const [fy, fm, fd] = dayParts(first.day)
    const [ly, lm, ld] = dayParts(last.day)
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
    expectancy: results.length ? netPnl.div(results.length) : null,
    best: results.length ? results.reduce((top, r) => (r.net.gt(top) ? r.net : top), at(results, 0).net) : null,
    worst: results.length ? results.reduce((low, r) => (r.net.lt(low) ? r.net : low), at(results, 0).net) : null,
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

/** 按盈亏币种分组；每组一份统计。币种按笔数多的在前。进行中的笔不进统计，所以只有进行中的币种没有这一组。 */
export function statsByCurrency(trips: readonly StatTrip[], options: StatsOptions): JournalStats[] {
  const groups = new Map<string, StatTrip[]>()
  for (const trip of trips) {
    if (trip.status !== 'closed') continue
    const list = groups.get(trip.pnlCurrency) ?? []
    list.push(trip)
    groups.set(trip.pnlCurrency, list)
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

/** 每个剧本的统计（剧本页用）：对属于它的交易单独算一份。 */
export function statsByPlaybook(
  trips: readonly StatTrip[],
  currency: string,
  options: StatsOptions,
): Map<string | null, JournalStats> {
  const groups = new Map<string | null, StatTrip[]>()
  for (const trip of trips) {
    if (trip.pnlCurrency !== currency || trip.status !== 'closed') continue
    const list = groups.get(trip.playbookId) ?? []
    list.push(trip)
    groups.set(trip.playbookId, list)
  }
  return new Map([...groups].map(([id, list]) => [id, computeStats(currency, list, options)]))
}

/** 台账的日期键 `YYYY-MM-DD` 拆成数；键是自己拼的，拆不出来就是 bug，抛出来。 */
function dayParts(day: string): [number, number, number] {
  const [year, month, date] = day.split('-').map(Number)
  if (year === undefined || month === undefined || date === undefined || [year, month, date].some(Number.isNaN))
    throw new RangeError(`ledger day key is not YYYY-MM-DD: ${JSON.stringify(day)}`)
  return [year, month, date]
}

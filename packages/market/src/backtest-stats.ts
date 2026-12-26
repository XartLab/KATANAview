// SPDX-License-Identifier: AGPL-3.0-only

// 策略报告的读数。原在回测面板里，参数优化（#1105）要在本机服务的线程里算同一套数，所以放市场包，页面和服务共用一份。
// 那个线程由 Node 直接跑源码，这里不引别的文件；要查交易日历的 R3 留在页面的 analysis-model.ts。
// 策略报告的风险与基准读数（#2170）：年化、夏普、索提诺、对买入持有与沪深 300 的对照。纯函数，口径都写在这里，报告页的说明从这里读。
// 口径（照 TradingView 策略测试器的 Sharpe / Sortino 帮助页，2026-11-27 读，只取定义，不抄代码）：
//  R1. 收益序列：每个交易日一个收益 r = 当天最后一根的权益 ÷ 前一天最后一根的权益 − 1，第一天的前一天是初始资金。TradingView 在已平交易跨两个月以上时用月收益、
//      否则用日收益；我们的回测通常不到两个月，也没有月度权益，所以一律用日收益（交易日的日历日，北京时间）。
//  R2. 无风险利率：年化 rf，默认 2%（TradingView 的默认值，strategy() 的 risk_free_rate 参数，帮助页写「by default, 2% annually」）。
//      这是 TradingView 的默认，不是 A 股的无风险利率：A 股口径（例如一年期国债收益率）没有定下来，标「待定」（测量票 #2391 的无风险利率口径），页面上可以改。折成每期 rf_d = (1 + rf)^(1/N) − 1。
//  R3. 一年的期数 N：A 股取那一年按上交所休市日历数出的交易日数（rules-cn.ts 的休市日历，没有日历的年份只排周末）；别的品种有周末的 K 线取 365，没有取 252。
//  R4. 夏普 = (mean(r) − rf_d) ÷ std(r) × √N，std 是样本标准差（n − 1）；不到 2 个收益、或 std 为 0 是 null（写「—」）。
//  R5. 索提诺 = (mean(r) − rf_d) ÷ DD × √N，下行偏差 DD = √(mean(min(0, r − rf_d)²))（分母是全部期数）；DD 为 0 是 null。
//  R6. 年化收益 = (期末权益 ÷ 初始资金)^(N ÷ n) − 1，n 是收益个数；期末权益 ≤ 0 或 n = 0 是 null。样本只有 n 天时年化是外推，页面把 n 写出来，不设「够不够」的线。
//      周线、月线没有日频数据，日频年化、夏普、索提诺一致不可用；区间收益与曲线仍照常给。
//  R7. 买入持有：第一根开盘买入、全仓持有到最后一根收盘，按初始资金折算，不计费用也不取整手；沪深 300：初始资金按第一个有值的收盘折算，之前没有值。两者都用同一套 R1–R6。
//  R8. 样本够不够：交易笔数（已平加未平）与有持仓的交易日数（只数 entryBar..exitBar 闭区间内真实观测到的北京日期，含两端，未平的到最后一根；同一天多根分钟线、几笔重叠交易都只算一天）。
//      净值大多数日子不动时标准差接近 0，夏普、索提诺会被放得很大（例：2 笔交易、夏普 −269.77），所以夏普与索提诺格子旁写出这两个数，低于下限时加一行提醒。
//      下限 MIN_SAMPLE_TRADES、MIN_SAMPLE_HELD_DAYS 没有出处，是起步值，标「待定」，测量票 #2391。

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const dayOf = (time: number) => Math.floor((time + BEIJING) / DAY)

/** 无风险利率的默认（%/年）：TradingView 的默认值，A 股口径待定（R2）。 */
export const DEFAULT_RISK_FREE_PERCENT = 2

/** R1：每个交易日的收益。 */
export function dailyReturns(times: readonly number[], equity: readonly number[], initial: number): number[] {
  const closes: number[] = []
  let day = Number.NaN
  for (let index = 0; index < equity.length; index++) {
    const today = dayOf(times[index] ?? index)
    if (today === day) closes[closes.length - 1] = equity[index]
    else {
      day = today
      closes.push(equity[index])
    }
  }
  const returns: number[] = []
  let previous = initial
  for (const value of closes) {
    returns.push(previous > 0 ? value / previous - 1 : 0)
    previous = value
  }
  return returns
}

export type RiskStats = {
  /** 日频收益个数（交易日数）；没有日频数据时是 0。 */
  periods: number
  perYear: number
  annualReturn: number | null
  sharpe: number | null
  sortino: number | null
}

const mean = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length

/** R4–R6。riskFreePercent 是年化百分数。 */
export function riskStats(
  returns: readonly number[],
  finalOverInitial: number,
  perYear: number,
  riskFreePercent: number,
): RiskStats {
  const n = returns.length
  const rf = (1 + riskFreePercent / 100) ** (1 / perYear) - 1
  const annualReturn = n > 0 && finalOverInitial > 0 ? finalOverInitial ** (perYear / n) - 1 : null
  if (n < 2) return { periods: n, perYear, annualReturn, sharpe: null, sortino: null }
  const average = mean(returns)
  const deviation = Math.sqrt(returns.reduce((total, value) => total + (value - average) ** 2, 0) / (n - 1))
  const downside = Math.sqrt(mean(returns.map((value) => Math.min(0, value - rf) ** 2)))
  const scale = Math.sqrt(perYear)
  return {
    periods: n,
    perYear,
    annualReturn,
    sharpe: deviation > 0 ? ((average - rf) / deviation) * scale : null,
    sortino: downside > 0 ? ((average - rf) / downside) * scale : null,
  }
}

/** R7：买入持有的权益曲线（每根一点）。 */
export function buyAndHold(firstOpen: number, closes: readonly number[], initial: number): number[] {
  return firstOpen > 0 ? closes.map((close) => (initial * close) / firstOpen) : closes.map(() => initial)
}

/** R7：基准的权益曲线；起点之前没有值的是 null。 */
export function benchmarkCurve(closes: readonly (number | null)[], initial: number): (number | null)[] {
  const base = closes.find((close): close is number => close !== null && close > 0)
  return closes.map((close) => (base === undefined || close === null ? null : (initial * close) / base))
}

/**
 * 一条对照曲线的读数：总收益、年化、夏普。buy-hold 的曲线第一天对着初始资金（买入在第一根开盘，第一天有真实的收益）；
 * 基准（沪深 300）只有收盘，第一个有值的收盘当起点，那一天没有收益，从第二天算起；null 的位置（起点之前）不算。
 * dailyMetrics 为 false 时只有区间收益；周线/月线没有日频数据，日频年化、夏普、索提诺不能算。
 */
export function curveStats(
  times: readonly number[],
  curve: readonly (number | null)[],
  initial: number,
  perYear: number,
  riskFreePercent: number,
  base: 'initial' | 'first',
  dailyMetrics = true,
): RiskStats & { totalReturn: number | null } {
  const first = curve.findIndex((value) => value !== null)
  if (first < 0) return { periods: 0, perYear, annualReturn: null, sharpe: null, sortino: null, totalReturn: null }
  const equity = curve.slice(first) as number[]
  const start = base === 'initial' ? initial : equity[0]
  const final = equity.at(-1)!
  const totalReturn = final / initial - 1
  if (!dailyMetrics) return { periods: 0, perYear, annualReturn: null, sharpe: null, sortino: null, totalReturn }
  const all = dailyReturns(times.slice(first), equity, start)
  const returns = base === 'initial' ? all : all.slice(1)
  return { ...riskStats(returns, final / start, perYear, riskFreePercent), totalReturn }
}

/** 样本下限的起步值（待定，测量票 #2391）：没有出处，只用来决定要不要提醒「夏普、索提诺只供参考」，不影响读数。 */
export const MIN_SAMPLE_TRADES = 30
export const MIN_SAMPLE_HELD_DAYS = 20

export type SampleSize = { trades: number; heldDays: number; low: boolean }

/**
 * R8：交易笔数与实际观测到的持仓交易日数，以及是不是低于下限。
 * 只数 times 里真实出现过的北京日期：周线/月线按周/月观测日算，不把中间的休市日或周末补出来；
 * 同一天的多根分钟线只算一天，几笔交易重叠的日子也只算一天。未平交易覆盖到最后一根。
 */
export function sampleSize(
  times: readonly number[],
  trades: { entryBar: number; exitBar: number | null }[],
): SampleSize {
  const last = times.length - 1
  // 覆盖区间用差分数组标在 bar 下标上：每笔交易覆盖 entryBar..exitBar（含），未平到最后一根。
  const coverage = new Int32Array(times.length + 1)
  for (const trade of trades) {
    const from = trade.entryBar
    const to = trade.exitBar ?? last
    if (from < 0 || from >= times.length || to < from || to >= times.length) continue
    coverage[from] += 1
    coverage[to + 1] -= 1
  }
  const heldDates = new Set<number>()
  let active = 0
  for (let index = 0; index < times.length; index++) {
    active += coverage[index]
    if (active > 0) heldDates.add(dayOf(times[index]))
  }
  const heldDays = heldDates.size
  return {
    trades: trades.length,
    heldDays,
    low: trades.length < MIN_SAMPLE_TRADES || heldDays < MIN_SAMPLE_HELD_DAYS,
  }
}

/** 读数用到的交易字段（页面的 BacktestTrade、执行包的 StrategyTrade 都满足）。 */
export type StatsTrade = { pnl: number; commission: number; open: boolean; entryBar: number; exitBar: number | null }

export type ReportStats = {
  count: number
  wins: number
  losses: number
  netProfit: number
  grossProfit: number
  /** ≤ 0。 */
  grossLoss: number
  /** 总盈利 / |总亏损|；没有亏损是 null。 */
  profitFactor: number | null
  /** 净盈亏 / 初始资金。 */
  totalReturn: number
  /** 盈利笔数 / 总笔数，没有交易是 null。 */
  winRate: number | null
  /** 每笔平均净盈亏，没有交易是 null。 */
  avgTrade: number | null
  largestWin: number
  largestLoss: number
  commission: number
  /** 权益从前高回落的最大金额（≤ 0）与占前高的比例。 */
  maxDrawdown: number
  maxDrawdownPct: number
  openPnl: number
  finalEquity: number
}

export function reportStats(
  trades: readonly StatsTrade[],
  equity: readonly number[],
  initialCapital: number,
): ReportStats {
  const closed = trades.filter((trade) => !trade.open)
  const wins = closed.filter((trade) => trade.pnl > 0)
  const losses = closed.filter((trade) => trade.pnl < 0)
  const sum = (list: readonly StatsTrade[]) => list.reduce((total, trade) => total + trade.pnl, 0)
  const grossProfit = sum(wins)
  const grossLoss = sum(losses)
  const netProfit = sum(closed)
  let peak = initialCapital
  let maxDrawdown = 0
  let maxDrawdownPct = 0
  for (const value of equity) {
    peak = Math.max(peak, value)
    const drop = value - peak
    if (drop < maxDrawdown) maxDrawdown = drop
    // 亏光就是 100%：欠出去的不再往下写。
    if (peak > 0) maxDrawdownPct = Math.max(-1, Math.min(maxDrawdownPct, drop / peak))
  }
  return {
    count: closed.length,
    wins: wins.length,
    losses: losses.length,
    netProfit,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss < 0 ? grossProfit / -grossLoss : null,
    totalReturn: netProfit / initialCapital,
    winRate: closed.length > 0 ? wins.length / closed.length : null,
    avgTrade: closed.length > 0 ? netProfit / closed.length : null,
    largestWin: wins.reduce((best, trade) => Math.max(best, trade.pnl), 0),
    largestLoss: losses.reduce((worst, trade) => Math.min(worst, trade.pnl), 0),
    commission: trades.reduce((total, trade) => total + trade.commission, 0),
    maxDrawdown,
    maxDrawdownPct,
    openPnl: sum(trades.filter((trade) => trade.open)),
    finalEquity: equity.at(-1) ?? initialCapital,
  }
}

// 参数优化（#1105，决策记录 0065）把一次回测切成样本内、样本外两段。脚本从头连着跑一遍，指标不用在样本外重新预热。
//  G1. 一段的盈亏 = 段末权益 − 段前权益，含没平的浮动盈亏，所以两段相加正好是整段。
//  G2. 笔数、胜率、盈利因子只数这一段里平仓的交易；跨过切分点的那笔算在平仓的那一段。
//  G3. 回撤从段前权益当前高起算，不带上一段的前高。

/** 样本内占多少根（待定：MT5 的前向期可选 1/2、1/3、1/4，这里取 7 比 3，落在 1/3 与 1/4 之间）。 */
export const IN_SAMPLE_SHARE = 0.7

/** 样本外从第几根开始。 */
export const splitBar = (bars: number): number => Math.floor(bars * IN_SAMPLE_SHARE)

export type SegmentStats = {
  /** 权益变化（G1），占段前权益的比例；段前权益不为正时比例是 null。 */
  profit: number
  returnRate: number | null
  /** 都 ≤ 0。 */
  maxDrawdown: number
  maxDrawdownRate: number
  sharpe: number | null
  profitFactor: number | null
  winRate: number | null
  /** 这一段里平仓的笔数。 */
  trades: number
}

export type SegmentBasis = {
  perYear: number
  riskFreePercent: number
  /** 有没有日频收益：周线、月线没有，夏普是 null。 */
  daily: boolean
}

/** 一次回测里 [from, to) 这几根的读数（G1–G3）。 */
export function segmentStats(
  run: { times: readonly number[]; equity: readonly number[]; trades: readonly StatsTrade[]; initialCapital: number },
  from: number,
  to: number,
  basis: SegmentBasis,
): SegmentStats {
  const base = from === 0 ? run.initialCapital : run.equity[from - 1]!
  const equity = run.equity.slice(from, to)
  const closed = run.trades.filter(
    (trade) => !trade.open && trade.exitBar !== null && trade.exitBar >= from && trade.exitBar < to,
  )
  const stats = reportStats(closed, equity, base)
  const returnRate = base > 0 ? stats.finalEquity / base - 1 : null
  const { sharpe } = basis.daily
    ? riskStats(
        dailyReturns(run.times.slice(from, to), equity, base),
        (returnRate ?? -1) + 1,
        basis.perYear,
        basis.riskFreePercent,
      )
    : { sharpe: null }
  return {
    profit: stats.finalEquity - base,
    returnRate,
    maxDrawdown: stats.maxDrawdown,
    maxDrawdownRate: stats.maxDrawdownPct,
    sharpe,
    profitFactor: stats.profitFactor,
    winRate: stats.winRate,
    trades: stats.count,
  }
}

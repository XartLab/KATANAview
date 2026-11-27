// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay } from '@katanaview/market/rules'

// 策略报告的风险与基准读数（#2170）：年化、夏普、索提诺、对买入持有与沪深 300 的对照。纯函数，口径都写在这里，报告页的说明从这里读。
// 口径（照 TradingView 策略测试器的 Sharpe / Sortino 帮助页，2026-11-27 读，只取定义，不抄代码）：
//  R1. 收益序列：每个交易日一个收益 r = 当天最后一根的权益 ÷ 前一天最后一根的权益 − 1，第一天的前一天是初始资金。TradingView 在已平交易跨两个月以上时用月收益、
//      否则用日收益；我们的回测通常不到两个月，也没有月度权益，所以一律用日收益（交易日的日历日，北京时间）。
//  R2. 无风险利率：年化 rf，默认 2%（TradingView 的默认值，strategy() 的 risk_free_rate 参数，帮助页写「by default, 2% annually」）。
//      这是 TradingView 的默认，不是 A 股的无风险利率：A 股口径（例如一年期国债收益率）没有定下来，标「待定」，页面上可以改。折成每期 rf_d = (1 + rf)^(1/N) − 1。
//  R3. 一年的期数 N：A 股取那一年按上交所休市日历数出的交易日数（rules-cn.ts 的休市日历，没有日历的年份只排周末）；别的品种有周末的 K 线取 365，没有取 252。
//  R4. 夏普 = (mean(r) − rf_d) ÷ std(r) × √N，std 是样本标准差（n − 1）；不到 2 个收益、或 std 为 0 是 null（写「—」）。
//  R5. 索提诺 = (mean(r) − rf_d) ÷ DD × √N，下行偏差 DD = √(mean(min(0, r − rf_d)²))（分母是全部期数）；DD 为 0 是 null。
//  R6. 年化收益 = (期末权益 ÷ 初始资金)^(N ÷ n) − 1，n 是收益个数；期末权益 ≤ 0 或 n = 0 是 null。样本只有 n 天时年化是外推，页面把 n 写出来，不设「够不够」的线。
//  R7. 买入持有：第一根开盘买入、全仓持有到最后一根收盘，按初始资金折算，不计费用也不取整手；沪深 300：初始资金按第一个有值的收盘折算，之前没有值。两者都用同一套 R1–R6。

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

/** R3：一年的期数。ashare 时按那一年的交易日数，否则按有没有周末的 K 线。 */
export function periodsPerYear(times: readonly number[], ashare: boolean): number {
  if (ashare) {
    const year = new Date((times.at(-1) ?? 0) + BEIJING).getUTCFullYear()
    let count = 0
    for (let at = Date.UTC(year, 0, 1); at < Date.UTC(year + 1, 0, 1); at += DAY)
      if (isTradingDay(new Date(at).toISOString().slice(0, 10), 'cn')) count++
    return count
  }
  return times.some((time) => [0, 6].includes(new Date(time).getUTCDay())) ? 365 : 252
}

export type RiskStats = {
  /** 收益个数（交易日数）。 */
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
 */
export function curveStats(
  times: readonly number[],
  curve: readonly (number | null)[],
  initial: number,
  perYear: number,
  riskFreePercent: number,
  base: 'initial' | 'first',
): RiskStats & { totalReturn: number | null } {
  const first = curve.findIndex((value) => value !== null)
  if (first < 0) return { periods: 0, perYear, annualReturn: null, sharpe: null, sortino: null, totalReturn: null }
  const equity = curve.slice(first) as number[]
  const start = base === 'initial' ? initial : equity[0]
  const all = dailyReturns(times.slice(first), equity, start)
  const returns = base === 'initial' ? all : all.slice(1)
  const final = equity.at(-1)!
  return { ...riskStats(returns, final / start, perYear, riskFreePercent), totalReturn: final / initial - 1 }
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { PineSeries, PineStrategy } from '@katanaview/pine-wasm'
import type { BacktestBreakEven } from '../../connections/sources/research'
import { runPine } from './client'
import { withPineCosts } from './costs'
import { barCloseTime, runWithSeries, type PineMarket } from './security'
import { barInterval, packBars, type PineScriptRun } from './study'

// Pine 策略的回本费率（#3987 第 2 项）：与 packages/execution/src/backtest-run.ts 的 findBreakEven 同一套找零算法。
// 平衡点按「滑点清零、带着它重跑一遍净盈亏正好是零」找，不拿零成本盈亏直接除以成交额：按权益定仓时成本变了数量也会变。

/** 找零点最多再跑几遍：每三遍至少把区间折半一次，数量连续时弦截几遍就到，跳过零的也缩到万分之一以内。 */
const MAX_STEPS = 40

type PineAt = (commissionPercent: number) => Promise<PineStrategy | null> | PineStrategy | null

function lastEquity(strategy: PineStrategy): number {
  let last = strategy.initial_capital
  for (const value of strategy.equity) if (value !== null) last = value
  return last
}

function strategyTurnover(strategy: PineStrategy): number {
  let turnover = 0
  for (const trade of strategy.trades) {
    turnover += trade.quantity * trade.entry_price
    if (trade.exit_bar !== null && trade.exit_price !== null) turnover += trade.quantity * trade.exit_price
  }
  return turnover
}

/** 给定「换一个每边百分比手续费（滑点为 0）重跑 Pine」的入口，找出平衡点；中途取消或运行失败交回 null。 */
export async function findPineBreakEvenCore(runAt: PineAt, signal?: AbortSignal): Promise<BacktestBreakEven | null> {
  if (signal?.aborted) return null
  const free = await runAt(0)
  if (!free || signal?.aborted) return null
  const capital = free.initial_capital
  const net = lastEquity(free) - capital
  const turnover = strategyTurnover(free)
  const noise = Math.max(capital, turnover) * 1e-12
  const zero = Math.max(net * 1e-6, noise)
  if (net <= noise || turnover <= 0) return { net, funding: null, commission: null, exact: true, fixed: true }

  const at = async (commissionPercent: number): Promise<number | null> => {
    if (signal?.aborted) return null
    const strategy = await runAt(commissionPercent)
    if (!strategy || signal?.aborted) return null
    return lastEquity(strategy) - capital
  }

  let low = 0
  let lowNet = net
  let guess = (net / turnover) * 100
  let value = await at(guess)
  if (value === null) return null
  if (Math.abs(value) <= zero) return { net, funding: null, commission: guess, exact: true, fixed: true }

  while (value > zero && guess < 100) {
    low = guess
    lowNet = value
    guess *= 2
    value = await at(guess)
    if (value === null) return null
  }
  const done = (finalNet: number): BacktestBreakEven => {
    const exact = Math.abs(finalNet) <= zero
    return { net, funding: null, commission: exact ? guess : low, exact, fixed: false }
  }
  if (value > zero) return done(value)

  let high = guess
  let highNet = value
  for (let step = 0; step < MAX_STEPS && Math.abs(value) > zero && high - low > high * 1e-9; step++) {
    // 弦截法快，落在边上不动时折半。
    const chord = low + ((high - low) * lowNet) / (lowNet - highNet)
    guess = step % 3 === 2 ? (low + high) / 2 : chord
    value = await at(guess)
    if (value === null) return null
    if (value > 0) [low, lowNet] = [guess, value]
    else [high, highNet] = [guess, value]
  }
  return done(value)
}

/** 在 Worker 里用同一段行情和参数找 Pine 策略的回本费率；request.security() 的外部品种只在首次加载一次并复用。 */
async function findPineBreakEven(
  script: PineScriptRun,
  bars: readonly Bar[],
  market?: PineMarket,
  signal?: AbortSignal,
): Promise<BacktestBreakEven | null> {
  if (bars.length === 0) return { net: 0, funding: null, commission: null, exact: true, fixed: true }
  const packed = packBars(bars)
  const intervalMs = script.intervalMs || barInterval(bars)
  const span = {
    from: bars[0]?.time ?? 0,
    until: barCloseTime(bars[bars.length - 1]?.time ?? 0, intervalMs / 1000),
    bars: bars.length,
    complete: true,
  }
  let cachedSeries: PineSeries[] | undefined
  let fetchedSeries = false
  return findPineBreakEvenCore(async (commissionPercent) => {
    const source = withPineCosts(script.source, { commission: commissionPercent, slippage: 0 })
    const run = (series?: PineSeries[]) =>
      runPine({
        ...script,
        source,
        // runPine 把这块缓冲区交给 Worker，交出去就空了；每次重跑都给一份新的。
        bars: packed.slice(),
        intervalMs,
        ticker: '',
        logs: false,
        series,
      })
    if (!fetchedSeries) {
      fetchedSeries = true
      const { outcome } = await runWithSeries(
        (series) => {
          cachedSeries = series
          return run(series)
        },
        market,
        span,
      )
      return outcome.ok && outcome.result.ok ? (outcome.result.strategy ?? null) : null
    }
    const outcome = await run(cachedSeries)
    return outcome.ok && outcome.result.ok ? (outcome.result.strategy ?? null) : null
  }, signal)
}

export const pineBreakEven = { find: findPineBreakEven }

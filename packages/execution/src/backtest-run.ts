// SPDX-License-Identifier: AGPL-3.0-only
import { barEnds } from './funding.ts'
import { netRebalance } from './net-rebalance.ts'
import {
  simulateStrategy,
  type StrategyBar,
  type StrategyIntentInput,
  type StrategyResult,
  type StrategySettings,
} from './strategy-sim.ts'

// 一次回测从意图到报告的几步，图上的回测、成本拨杆、参数优化都走这里：
//  R1. 资金费历史盖不住持仓：不算一半，去掉资金费重来，写明缺哪段（funding.ts 的 F2）。
//  R2. 先看亏光再看 R1：亏光（strategy-sim.ts 的 S15）以后不再持仓，后面缺不缺资金费不相干。
//  R3. 样本内 = 只有切分点以前那段数据时的回测（决策记录 0065），见 runSplit。

export type { FundingRow } from './funding.ts'
export type { StrategyResult as BacktestOutcome, StrategySettings as BacktestSettings } from './strategy-sim.ts'

export function runBacktest(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: StrategySettings,
): StrategyResult {
  const outcome = execute(bars, intents, settings)
  if (outcome.funding?.kind !== 'missing') return outcome
  return { ...execute(bars, intents, withoutFunding(settings)), funding: outcome.funding }
}

const withoutFunding = ({ funding: _funding, ...rest }: StrategySettings): StrategySettings => rest

function execute(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: StrategySettings,
): StrategyResult {
  const raw = simulateStrategy(bars, intents, settings)
  return settings.netRebalance ? netRebalance(bars, raw, settings) : raw
}

/** 只有前 count 根时的设置：按根给的（涨跌停价、日序号）和资金费历史一起截断。 */
function upTo(bars: readonly StrategyBar[], settings: StrategySettings, count: number): StrategySettings {
  const { ashare, exits, funding } = settings
  const end = barEnds(bars.slice(0, count)).at(-1) ?? 0
  return {
    ...settings,
    ...(ashare
      ? { ashare: { ...ashare, limits: ashare.limits.slice(0, count), days: ashare.days.slice(0, count) } }
      : {}),
    ...(exits ? { exits: { ...exits, days: exits.days?.slice(0, count) } } : {}),
    ...(funding ? { funding: { ...funding, rows: funding.rows.filter((row) => row.time < end) } } : {}),
  }
}

/**
 * 样本内和整段各跑一遍（决策记录 0065）：样本内先把数据截到切分点再从头跑，后面的行情、日期、资金费历史它都拿不到；
 * 资金费算不算也由它自己那段定。intentsOf 拿前几根算意图，脚本也只看得到这几根。
 * wholeFunding 是 false：整段（样本外从它里面切）不算资金费，样本内照旧。同一批里有的组整段缺历史时用。
 */
export function runSplit(
  bars: readonly StrategyBar[],
  intentsOf: (count: number) => readonly StrategyIntentInput[],
  settings: StrategySettings,
  split: number,
  wholeFunding = true,
): { whole: StrategyResult; inSample: StrategyResult } {
  return {
    whole: runBacktest(bars, intentsOf(bars.length), wholeFunding ? settings : withoutFunding(settings)),
    inSample: runBacktest(bars.slice(0, split), intentsOf(split), upTo(bars, settings, split)),
  }
}

export type BreakEven = {
  /** 一分成本不收时的盈亏，和其中的资金费（没算资金费是 null）。 */
  net: number
  funding: number | null
  /** 没有滑点、手续费收到这么多（百分比）时盈亏归零；不收也不赚是 null。 */
  commission: number | null
  /** 带着它重跑正好是零；不然是盈亏在这里由正变负，数量取整或强平让它跳过了零。 */
  exact: boolean
  /** 成交数量不随成本变，换一档成本也还是这个平衡点。 */
  fixed: boolean
}

/** 找零点最多再跑几遍：每三遍至少把区间折半一次，数量连续时弦截几遍就到，跳过零的也缩到万分之一以内。 */
const MAX_STEPS = 40

/** 平衡点按「重跑一遍就是零」找，不能拿零成本的盈亏除以成交额：按权益定数量时，成本变了成交额也变。 */
export function findBreakEven(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: StrategySettings,
): BreakEven {
  const capital = settings.initialCapital
  const at = (commissionPercent: number) => {
    const result = runBacktest(bars, intents, { ...settings, commissionPercent, slippageTicks: 0 })
    return { result, net: (result.equity.at(-1) ?? capital) - capital }
  }
  const free = at(0)
  const { net } = free
  const funding =
    free.result.funding?.kind === 'ok' ? free.result.funding.charges.reduce((sum, item) => sum + item.amount, 0) : null
  const turnover = free.result.fills.reduce((sum, fill) => sum + fill.qty * fill.price, 0)
  // 零：不收成本时盈亏的百万分之一以内。不能按本金算，本金大、仓位小的，赚的全在这一点里。noise 是账面数字相加剩下的误差。
  const noise = Math.max(capital, turnover) * 1e-12
  const zero = Math.max(net * 1e-6, noise)
  if (net <= noise || turnover <= 0) return { net, funding, commission: null, exact: true, fixed: true }
  let low = 0
  let lowNet = net
  let guess = (net / turnover) * 100
  let value = at(guess).net
  if (Math.abs(value) <= zero) return { net, funding, commission: guess, exact: true, fixed: true }
  while (value > zero && guess < 100) {
    low = guess
    lowNet = value
    guess *= 2
    value = at(guess).net
  }
  const done = (): BreakEven => {
    const exact = Math.abs(value) <= zero
    return { net, funding, commission: exact ? guess : low, exact, fixed: false }
  }
  if (value > zero) return done()
  let high = guess
  let highNet = value
  for (let step = 0; step < MAX_STEPS && Math.abs(value) > zero && high - low > high * 1e-9; step++) {
    // 弦截法快，落在边上不动时折半。
    const chord = low + ((high - low) * lowNet) / (lowNet - highNet)
    guess = step % 3 === 2 ? (low + high) / 2 : chord
    value = at(guess).net
    if (value > 0) [low, lowNet] = [guess, value]
    else [high, highNet] = [guess, value]
  }
  return done()
}

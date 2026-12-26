// SPDX-License-Identifier: AGPL-3.0-only
import type { FundingResult } from './funding.ts'
import { netRebalance, rebalances } from './net-rebalance.ts'
import {
  simulateStrategy,
  type StrategyBar,
  type StrategyIntentInput,
  type StrategyResult,
  type StrategySettings,
} from './strategy-sim.ts'

// 一次回测从意图到报告的几步，图上的回测、成本拨杆、参数优化都走这里：
//  R1. 资金费历史盖不住持仓：不算一半，去掉资金费重来，写明缺哪段（funding.ts 的 F2）。
//  R2. 某根收盘权益到 0（#3219）：停在那一根，按收盘价平掉，后面不再交易。先照常跑一遍找出是哪一根，再停在那里重跑：
//      同向调仓的差额是事后抵的，撮合当时的权益多扣了成本，不能拿来判。一根里面跌破又涨回来的看不出。
//      先看亏光再看 R1：亏光以后不再持仓，后面缺不缺资金费不相干，不能因为缺了就连亏光一起撤掉。
//  R3. 样本内只看切分点以前的行情和意图（决策记录 0065），见 runSplit。

export type { FundingRow } from './funding.ts'

export type BacktestSettings = StrategySettings & {
  /** 同向调仓按净变化量算（net-rebalance.ts）。 */
  netRebalance?: boolean
}

export type BacktestOutcome = StrategyResult & {
  /** 第几根收盘时本金亏光；没亏光没有这一项。 */
  ruined?: number
}

export const runBacktest = (
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: BacktestSettings,
): BacktestOutcome => execute(bars, intents, settings).outcome

/** raw 是抵掉同向调仓以前的那份成交。 */
function execute(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: BacktestSettings,
): { outcome: BacktestOutcome; raw: StrategyResult } {
  let used = settings
  let missing: FundingResult | null = null
  let raw!: StrategyResult
  const once = (haltBar?: number) => {
    const all = haltBar === undefined ? used : { ...used, haltBar }
    raw = simulateStrategy(bars, intents, all)
    return used.netRebalance ? netRebalance(bars, raw, all, intents) : raw
  }
  // 本金的十亿分之一以内算亏光：买卖抵下来会剩一点浮点误差，不能当成还有钱。
  const broke = settings.initialCapital * 1e-9
  const through = () => {
    const result = once()
    const ruined = result.equity.findIndex((value) => value <= broke)
    return { result: ruined >= 0 ? once(ruined) : result, ruined }
  }
  let { result, ruined } = through()
  if (result.funding?.kind === 'missing') {
    missing = result.funding
    const { funding: _funding, ...rest } = used
    used = rest
    ;({ result, ruined } = through())
  }
  const outcome = { ...result, ...(missing ? { funding: missing } : {}), ...(ruined >= 0 ? { ruined } : {}) }
  return { outcome, raw }
}

/**
 * 整段跑一遍，再给出样本内那一份（决策记录 0065）。权益只用到当根的成交，两份在切分点以前本来就一样；不一样的只有正调着仓的：
 * 平仓在切分点前成交、补进场在后面，这笔算没算平仓要看后面的量。这时样本内单独跑一遍，后面的行情一点都不看。
 */
export function runSplit(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: BacktestSettings,
  split: number,
): { whole: BacktestOutcome; inSample: BacktestOutcome } {
  const { outcome: whole, raw } = execute(bars, intents, settings)
  if (!settings.netRebalance || settings.ashare) return { whole, inSample: whole }
  const { joined } = rebalances(raw, intents)
  const crossed = joined.some(
    (join, index) => join && (raw.trades[index - 1]?.exitBar ?? split) < split && raw.trades[index]!.entryBar >= split,
  )
  if (!crossed) return { whole, inSample: whole }
  const before = intents.filter((intent) => intent.bar < split)
  return { whole, inSample: runBacktest(bars.slice(0, split), before, settings) }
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
  settings: BacktestSettings,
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

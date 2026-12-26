// SPDX-License-Identifier: AGPL-3.0-only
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
//  R2. 权益到 0（#3219）：当场强平，后面不再交易。照 TradingView 的 margin call：权益（含浮动盈亏）不够保证金就平，看的是盘中的价，
//      https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/ （2026-12-27 读）
//      这里不限仓位大小，保证金率就是 0，所以条件是权益 ≤ 0，平掉的是全部仓位，价是它的强平价：正好让权益（扣掉平仓手续费）为 0。
//      跳空越过强平价也按这个价记，账户最多亏到 0；这一点帮助页没写，是我们定的。
//      先照常跑一遍找出是哪一根，再停在那里重跑：同向调仓的差额是事后抵的，撮合当时的权益多扣了成本，不能拿来判。
//      一根里面先后只看得出大概：那根有出场就看到出场价为止；进场不在开盘的，只看收盘。
//      先看亏光再看 R1：亏光以后不再持仓，后面缺不缺资金费不相干，不能因为缺了就连亏光一起撤掉。
//  R3. 样本内只看切分点以前的行情和意图（决策记录 0065），见 runSplit。

export type { FundingRow } from './funding.ts'

export type BacktestSettings = StrategySettings & {
  /** 同向调仓按净变化量算（net-rebalance.ts）。 */
  netRebalance?: boolean
}

export type BacktestOutcome = StrategyResult & {
  /** 本金在第几根亏光；没亏光没有这一项。 */
  ruined?: number
}

export function runBacktest(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: BacktestSettings,
): BacktestOutcome {
  const outcome = execute(bars, intents, settings)
  if (outcome.funding?.kind !== 'missing') return outcome
  return { ...execute(bars, intents, withoutFunding(settings)), funding: outcome.funding }
}

const withoutFunding = ({ funding: _funding, ...rest }: BacktestSettings): BacktestSettings => rest

type Halt = NonNullable<StrategySettings['halt']>

/** R2。 */
function execute(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: BacktestSettings,
): BacktestOutcome {
  const once = (halt?: Halt) => {
    const all = halt ? { ...settings, halt } : settings
    const raw = simulateStrategy(bars, intents, all)
    return { raw, net: settings.netRebalance ? netRebalance(bars, raw, all) : raw }
  }
  // 本金的十亿分之一以内算亏光：买卖抵下来会剩一点浮点误差，不能当成还有钱。
  const dust = settings.initialCapital * 1e-9
  const first = once()
  let halt = findRuin(bars, first.raw, first.net.equity, settings, dust)
  if (!halt) return first.net
  // 从那一刻的行情价出发，把剩下的权益摊到仓位上，挪到正好为 0。权益跟平仓价成正比，一次就到；多跑是因为费用有最低收费、调仓要重抵。
  let { raw, net } = once(halt)
  for (let step = 0; step < 4; step++) {
    const left: number = net.equity[halt.bar]!
    const fill = raw.fills.find(
      (item) => item.bar === halt!.bar && raw.trades[item.trade]?.exitReason === 'ruined' && item.role === 'exit',
    )
    if (Math.abs(left) <= dust || !fill) break
    const rate = settings.ashare ? 0 : settings.commissionPercent / 100
    const move: number = left / fill.qty
    halt = { ...halt, price: halt.price + (fill.side === 'sell' ? -move / (1 - rate) : move / (1 + rate)) }
    ;({ raw, net } = once(halt))
  }
  const { bar } = halt
  return { ...net, equity: net.equity.map((value, index) => (index < bar ? value : 0)), ruined: bar }
}

/** 权益头一次到 0 是哪一根，拿着的仓位那时按什么价算；没有是 null。成交看 raw（那一刻真拿着多少），权益看抵完调仓以后的。 */
function findRuin(
  bars: readonly StrategyBar[],
  raw: StrategyResult,
  equity: readonly number[],
  settings: BacktestSettings,
  dust: number,
): Halt | null {
  const slip = Number(settings.tickSize) * (settings.slippageTicks + 1)
  let held = 0
  let before = settings.initialCapital
  let next = 0
  for (const [index, bar] of bars.entries()) {
    const carried = held
    const start = next
    while (next < raw.fills.length && raw.fills[next]!.bar === index) next++
    const fills = raw.fills.slice(start, next)
    for (const { side, qty } of fills) held += side === 'buy' ? qty : -qty
    if (Math.abs(held) < 1e-12) held = 0
    const end = equity[index]!
    const worst = (position: number, prices: readonly number[]) =>
      position > 0 ? Math.min(...prices) : Math.max(...prices)
    // 带进来的仓位这一根平过：平之前到过的最差价就是出场价。
    const exits = fills.filter(({ role }) => role === 'exit').map(({ price }) => price)
    if (carried !== 0 && exits.length > 0) {
      const price = worst(carried, exits)
      if (before + carried * price <= dust || (held === 0 && end <= dust)) return { bar: index, price, when: 'open' }
    }
    if (held !== 0) {
      const atOpen = fills.every(({ price }) => Math.abs(price - bar.open) <= slip)
      const price = atOpen ? worst(held, [bar.low, bar.high]) : bar.close
      if (end + held * (price - bar.close) <= dust) return { bar: index, price, when: 'close' }
    } else if (end <= dust) return { bar: index, price: bar.close, when: 'close' }
    before = end - held * bar.close
  }
  return null
}

/**
 * 样本内拿切分点以前的行情单独跑一遍（决策记录 0065），后面的价和量都碰不到它。
 * 资金费算不算看整段：历史缺了一截，两边都不算，跟同参数单独回测的那份报告一致。缺历史是数据没取到，不是行情。
 */
export function runSplit(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: BacktestSettings,
  split: number,
): { whole: BacktestOutcome; inSample: BacktestOutcome } {
  const whole = runBacktest(bars, intents, settings)
  const used = whole.funding?.kind === 'missing' ? withoutFunding(settings) : settings
  const before = intents.filter((intent) => intent.bar < split)
  return { whole, inSample: runBacktest(bars.slice(0, split), before, used) }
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

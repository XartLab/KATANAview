// SPDX-License-Identifier: AGPL-3.0-only
import { availableToSell, dec, D, ZERO, type Dec, type Side, floorLot } from '@katanaview/ledger'
import {
  barMatcher,
  barPoints,
  freshLegs,
  type BarPrint,
  type EngineFill,
  type EngineOrder,
  type MatchRules,
} from './matching.ts'
import { at } from './at.ts'
import { barEnds, fundingMeter, type FundingResult, type FundingSettings } from './funding.ts'
import { refundOf, rejoins } from './net-rebalance.ts'

// 脚本策略的成交（决策记录 2026-11-15「脚本策略接口」）：脚本只交「意图序列」（第几根、进 / 平 / 全平、信号号、方向、数量），
// 这里把意图换成市价委托，交给回放撮合的 K 线估算（matching.ts 的 matchBar，决策记录 0032 的 B1、B2）成交，不另写撮合规则。
// 不碰台账与网关：这是研究用的模拟，不是账户（产品底线「fixture、模拟、回放、实盘账户不得混为一个模式」）。
// 规矩（照 Pine 的默认，只读概念、不抄代码，Pine v6 参考手册 strategy()，待核对）：
//  S1. 一个净仓位（Pine 默认 pyramiding = 1）：同向再进忽略；反向进场先平再开（Pine 的 strategy.entry 反手）。
//  S2. 第 i 根收盘时的意图，委托的 activeFrom 是第 i+1 根的开盘时刻，按 B1 从第 i+1 根起参与，市价从开盘价起吃量（B2，
//      Pine 默认 process_orders_on_close = false 也是下一根开盘成交）。最后一根的意图没有下一根，不成交。
//  S3. 判断「同向」「有没有仓位」看的是已成交的仓位加上还没成交完的市价委托（量不够时委托跨根成交，意图按它成交完以后的仓位算）。
//      止盈是限价，卖掉一部分以后剩下的不一定再到价，仓位当还在手上；要平仓或反手时撤掉它，手上的全按市价平，不留旧仓。
//      要平仓或反手时，先撤掉还没成交完的进场委托（剩下的量不再买），只平已成交的那部分；在场的委托因此最多是一张出场加一张进场，
//      量一直是 0 的数据源上也不会越积越多。跟 Pine 的差别（推测，待核对）：同一根里先 entry 再 close，这里进场直接撤掉，
//      Pine 的 strategy.close 只平已有的仓位、进场单下一根照样成交。到最后一根还没成交完的委托记进 skipped（unfilled），报告写原因。
//  S4. 数量：fixed 是 qty_value；percent_of_equity 是 权益 × 百分比 ÷ 信号那根的收盘价；cash 是 金额 ÷ 收盘价。脚本给了正数就用脚本的。按数量步长向下取整，取整成 0 的进场不下单。
//      percent_of_equity 把进场的手续费也算在这笔钱里：数量 × 价 ×（1 + 费率）= 权益 × 百分比，全仓买入后不欠钱；A 股的最低佣金照算。
//      TradingView 的官方文档只写了「权益的百分比」，没写扣不扣手续费（2026-12-27 读
//      https://www.tradingview.com/support/solutions/43000628599-strategy-properties/ ）；按 PyneCore 对着 TradingView 量出来的算法
//      （https://github.com/PyneSys/pynecore f14acbb 的 lib/strategy/__init__.py 里 _default_entry_qty，只读思路、没拷代码）。
//      cash 是名义金额，不扣。下一根开盘跳高时照样会略超，跟 TradingView 帮助页杠杆那篇的例子一样按信号那根的收盘价定。
//  S5. 手续费是每笔成交额 × 百分比，算进那笔交易的净盈亏。滑点是跳数，由 matchBar 加在市价成交价上（买加卖减）。
//  S6. 交易的浮盈浮亏极值按持仓期间每根的高低价算（进场那根从成交以后算整根，偏宽，同 Pine 的 max_runup 粗算，待核对）。
//  S7. 权益 = 现金 + 持仓 × 这一根的收盘价，每根收盘记一点。没平的那笔是「未平」，净盈亏按最后一根收盘价计。
// A 股约束（给了 settings.ashare 才有，#2170；规则的数值由调用方从 market/rules 与 paper-defaults 取来交进来，这里不另存一份）：
//  S8. 只做多（A 股没有融券做空的回测口径）：空单意图记成 no-short，不下单。数量按 lot 取整（不到 min 记 zero-qty），超过 max 的削到 max。
//  S9. 涨停价买不到：进场委托要成交的那一根，开盘价 ≥ 当天涨停价，这张买单撤掉（不拖到以后的日子，不然成交价与信号隔了几天），记 skipped 的 limit-up。
//      「开盘在涨停价上」是回测里通行的口径（一字板买不进）；盘中才封板的不算。
//  S10. 跌停价卖不掉：出场委托要成交的那一根，开盘价 ≤ 当天跌停价，这一根不成交，委托留到下一根（卖出必须出得去），记进 blocks。
//  S11. T+1：当天（交易日，由调用方给每根的日序号）买入的部分当天不能卖：出场委托这一根最多卖「这一根开始时的持仓 − 当天此前买入的」，
//      卖不了的留到下一根，记进 blocks。
//  S12. 费用：佣金 = max(最低佣金, 成交额 × 佣金率)、过户费 = 成交额 × 过户费率（买卖都收），印花税 = 成交额 × 印花税率（只卖出收）；
//      三项都算进那笔交易的手续费（净盈亏已扣）。滑点照旧是跳数。
//  S13. 滑点封顶（#3039）：加了滑点的买价不高于当天涨停价、卖价不低于当天跌停价（交易所不收越过涨跌停价的申报）；封掉的部分不算滑点成本。
// 离场规则（给了 settings.exits 才有，#3039；口径照 TSP e86be45 backend/app/backtest/etf_minute.py 的 _Lot.risk（234–250 行）与
// 2026-12-24 读的 backend/tests/backtest/test_signal_backtest.py、test_engine_portfolio.py、test_limit_down_close_exit.py，
// 同根先后照 QuantDinger 3a8289f backend_api_python/app/services/strategy_v2/protection.py 的 conservative 档（_choose，467 行）；只读思路、没拷代码）：
//  X1. 止损 / 止盈线 = 持仓均价 ×（1 ∓ 百分比），按最小价位四舍五入。进场成交以后挂上，持仓期间跟着均价改。
//      止损是触发价的止损单（matchBar B4：盘中到价按触发价成交，开盘就越过时按开盘价，也就是两者里更差的那个），止盈是限价单（B3：按止盈价成交，
//      跳空高开也按止盈价，不把跳空的好处算进来，取两者里更差的）；同一根两条线都到了，止损先走（B6、QuantDinger conservative）。
//      止损加滑点（照市价单），止盈是限价不加。
//  X2. 有平仓委托在场（信号出场、到期顺延的）时不挂止损止盈：开盘先走排好的出场（TSP test_scheduled_open_exit_precedes_gap_stop_loss）。
//  X3. 到了线却卖不出（T+1 当天买的、开盘就在跌停价上）：这张单记成已触发、改成市价，下一根能卖的时候按开盘价卖，交易标「顺延」与原因。
//      跟 TSP 的差别：TSP 从「第一个能卖的日子」才开始看最低价（test_stop_loss_uses_intraday_low_from_first_sellable_day），
//      买入当天的最低价不算；这里买入当天到了线也算触发、次日开盘卖（#3039 定的口径，更保守）。
//  X4. 最长持有 N 个交易日（days 数，休市日本来就没有 K 线）：进场那天是第 0 天，第 N 天最后一根按收盘价卖（减滑点，跌停价封底），原因「到期」。
//      收盘就在跌停价上（封死）卖不出，顺延到下一根开盘（TSP test_close_t_exit_deferred_past_sealed_limit_down）。
//  X6. 进场与保护单同一根（#3041 审阅）：进场成交以后才挂的保护单，这一根只用进场最后一次成交之后的路径点与剩下的量（matchBar 的 B9），
//      不把整根重撮一遍；这笔交易开始出场（止损止盈触发、到期、信号出场成交）时，没成交完的进场余单撤掉，不再买进已经在平的那笔。
//  X5. 每笔交易记出场原因（信号、止损、止盈、到期）；被 T+1 或跌停推迟的记「顺延」与原定的价（止损止盈是线价、信号是第一次被挡那根的开盘、到期是那天的收盘），
//      报告据此算顺延少卖了多少。
// 资金费与亏光（#1105、#3219）：
//  S14. 给了 settings.funding 就边撮合边结算，进现金，所以后面按权益定的数量跟着变。结算看成交落在路径的哪一刻（开盘、盘中、收盘），不看记账的 time。
//  S15. 强平：账上的钱（现金 + 仓位按现价平掉，扣掉平仓手续费）到 0 就当场全平，跟止损、止盈同级，沿同一条路径谁先到谁先成交。
//      照 TradingView 的 margin call：权益（含浮动盈亏）不够保证金就平，看的是盘中的价，
//      https://www.tradingview.com/support/solutions/43000717375-how-to-simulate-trading-with-leverage-in-pine-script/ （2026-12-27 读）
//      这里不限仓位大小，保证金率就是 0，所以平掉的是全部仓位。强平价用那一刻真拿着的仓位和现金算，每次成交、每期资金费以后重算重判。
//      路径走到强平价就按强平价成交；一开始就越过了（跳空、刚扣完一笔费用）按当时的价，亏过头的记在 ruined.short，账户记 0。不加滑点。
//      A 股的 T+1 和跌停不拦强平：账已经到 0，拖到能卖的那天只会让权益变成负的。
//      两个路径点之间价格当作匀速走，资金费落在中间的，先走到那一刻的价再收付；同一段里已经有成交的，那一段的都在成交前结清（F1 的老口径）。
//      强平以后委托全撤，意图不再下单，资金费不再收付，权益一直是 0。
//      netRebalance 的两腿实际只成交差额，判强平时把多收的手续费和滑点加回来；平掉了、补回来的那张
//      还没成交时，要补回来的那部分当一直在手上，跌穿了照样平。
//  S16. A 股不能欠钱：每笔买入成交前，按剩下的现金连这一笔的手续费（分几笔成交就收几次最低佣金）截到整手，不够的撤掉，记 no-cash。

/** 一根 K 线：time 开盘时刻（毫秒）。数是 JS 数（脚本里也是 f64）。 */
export type StrategyBar = { time: number; open: number; high: number; low: number; close: number; volume: number }

/** 脚本的一条意图（形状同 @katanaview/script 的 StrategyIntent；执行包不依赖脚本包，这里按形状写一份）。 */
export type StrategyIntentInput =
  | { bar: number; kind: 'entry'; signal: number; direction: 1 | -1; qty: number | null }
  | { bar: number; kind: 'close'; signal: number }
  | { bar: number; kind: 'closeAll' }

export type StrategyQtyType = 'fixed' | 'percent_of_equity' | 'cash'

/** A 股约束（S8–S12）：数值由调用方交进来。limits、days 与 bars 等长。 */
export type AshareSettings = {
  settlement: 'T+0' | 'T+1'
  lot: { min: number; step: number; max?: number }
  /** 每根当天的涨停价与跌停价；null 是这天不设涨跌幅或不知道前收（第一根、新股前几天），这一根不拦。 */
  limits: readonly ({ up: number; down: number } | null)[]
  /** 每根属于第几个交易日（同一天的值相同，递增即可）。 */
  days: readonly number[]
  /** 比例都是小数（0.0005 = 万 5）；佣金每笔不足 commissionMin 的按 commissionMin 收。 */
  fees: { commissionRate: number; commissionMin: number; stampRate: number; transferRate: number }
}

/** 离场规则（X1–X5）：百分比是百分数（5 = 5%），null 是不开。 */
export type ExitSettings = {
  stopLossPercent: number | null
  takeProfitPercent: number | null
  maxHoldDays: number | null
  /** 每根属于第几个交易日（同 AshareSettings.days）；不给时用 ashare.days，再没有按每根一天。 */
  days?: readonly number[]
}

/** ruined 是亏光强平（S15）。 */
export type ExitReason = 'signal' | 'stop-loss' | 'take-profit' | 'max-hold' | 'ruined'
/** 出场被推迟的原因：开盘（或到期那天收盘）在跌停价上、T+1 当天买的不能卖。 */
export type ExitDeferral = 'limit-down' | 't1'

export type StrategySettings = {
  initialCapital: number
  /** 每笔成交额的百分比（0.1 是千分之一）。 */
  commissionPercent: number
  slippageTicks: number
  /** 品种的最小价位、数量步长（"0" 是不取整），十进制写法。 */
  tickSize: string
  qtyStep: string
  qtyType: StrategyQtyType
  qtyValue: number
  ashare?: AshareSettings
  exits?: ExitSettings
  /** 永续的资金费历史（S14）。 */
  funding?: FundingSettings
  /** 同向调仓按净变化量算（net-rebalance.ts）；这里只用来判强平（S15）。 */
  netRebalance?: boolean
}

export type StrategyFill = {
  bar: number
  time: number
  side: Side
  qty: number
  price: number
  commission: number
  /** 这笔成交属于第几笔交易（trades 的序号），是进场还是出场。 */
  trade: number
  role: 'entry' | 'exit'
  /** 进场单是哪根收盘下的；量不够时成交会晚好几根。 */
  placed?: number
  /** 挂单成交：没有滑点。界面换滑点估算时要知道哪几笔不用加。 */
  maker?: true
  /** 给了资金费才有：成交落在路径的哪一刻，结算按它算（S14）。 */
  settledAt?: number
}

/** 一笔交易（字段照 KatanaUI StrategyReport 的 ReportTrade，加上 K 线序号与「未平」）。 */
export type StrategyTrade = {
  id: number
  side: 'long' | 'short'
  /** 进场的信号号；出场是平这笔的信号号，反手或全平时是 null。 */
  signal: number
  exitSignal: number | null
  entryBar: number
  entryTime: number
  /** 进场均价、出场均价。 */
  entryPrice: number
  exitBar: number | null
  exitTime: number | null
  exitPrice: number | null
  quantity: number
  commission: number
  /** 净盈亏（已扣手续费，算上资金费）；未平的按最后一根收盘价计。 */
  pnl: number
  maxRunup: number
  maxDrawdown: number
  open: boolean
  /** 出场原因（X5）；未平的是 null。 */
  exitReason: ExitReason | null
  /** 止损、止盈的触发价；别的原因是 null。 */
  exitTrigger: number | null
  /** 出场被推迟过（X3、X4、S10、S11）：第一次被挡的原因，和原定能卖到的价；没推迟是 null。 */
  exitDeferred: ExitDeferral | null
  exitIntended: number | null
}

export type StrategyResult = {
  trades: StrategyTrade[]
  fills: StrategyFill[]
  /** 每根收盘时的权益，长度等于根数。 */
  equity: number[]
  /** 没下单的意图（数量取整成 0、最后一根），给报告的「属性」页写原因。 */
  skipped: { bar: number; reason: 'zero-qty' | 'last-bar' | 'unfilled' | 'limit-up' | 'no-short' | 'no-cash' }[]
  /** A 股约束拦下的出场（这一根没卖成、留到下一根）：跌停卖不掉、T+1 当天不能卖；没给 ashare 时是空的。 */
  blocks: { bar: number; reason: 'limit-down' | 't1' }[]
  /** 手续费的三个部分（合计 = 各笔交易手续费之和）：佣金、印花税、过户费；没给 ashare 时印花税与过户费是 0。
   * slippage 是滑点让成交价变差的金额（不在手续费里，已经算在成交价里；涨跌停封掉的部分不算，S13）。 */
  costs: { commission: number; stamp: number; transfer: number; slippage: number }
  /** 给了资金费历史才有：已经算进权益与每笔的净盈亏。 */
  funding?: FundingResult
  /** 哪一根亏光的（S15）；没亏光没有这一项。short 是亏过头、没记到账户上的部分，走到强平价当场平掉的是 0。 */
  ruined?: { bar: number; short: number }
}

type Pending = {
  order: EngineOrder
  role: 'entry' | 'exit'
  trade: number
  signal: number | null
  placed?: number
  /** 出场单的原因；保护单（止损、止盈）还没触发前 protective 为真，不算进「在场委托」（S3）。 */
  reason?: ExitReason
  protective?: boolean
  /** 第一次被挡的原因与原定的价（X5）。 */
  deferred?: ExitDeferral
  intended?: number
  /** 止损、止盈的线。 */
  trigger?: number
  basis?: number
}

type Open = {
  trade: StrategyTrade
  /** 已进场的数量、已出场的数量（Dec，按步长成交）。 */
  entered: Dec
  exited: Dec
  entryCost: number
  exitValue: number
  /** 到现在收付的资金费。 */
  funding: number
}

const num = (value: number): Dec => new D(value)

// 同一根行情会在样本内、整段和不同参数下反复撮合。只复用价量和路径，剩余量每次从头算。
const paths = new WeakMap<StrategyBar, { source: StrategyBar; bar: BarPrint; points: ReturnType<typeof barPoints> }>()

function prepareBar(raw: StrategyBar, end: number) {
  const cached = paths.get(raw)
  const { time, open, high, low, close, volume } = raw
  if (cached && cached.bar.end === end) {
    const { source } = cached
    if (
      time === source.time &&
      open === source.open &&
      high === source.high &&
      low === source.low &&
      close === source.close &&
      volume === source.volume
    )
      return cached
  }
  const bar = { time, end, open: num(open), high: num(high), low: num(low), close: num(close), volume: num(volume) }
  const prepared = { source: { time, open, high, low, close, volume }, bar, points: barPoints(bar) }
  paths.set(raw, prepared)
  return prepared
}

/** 止损止盈线：均价 ×（1 + 有符号的百分比 ÷ 100），按最小价位四舍五入（X1）；不知道最小价位（"0"）不取整。 */
export function exitLine(price: number, signedPercent: number, tick: Dec): number {
  const raw = num(price)
    .times(num(100 + signedPercent))
    .div(100)
  return (tick.isZero() ? raw : raw.div(tick).integerValue(D.ROUND_HALF_UP).times(tick)).toNumber()
}

export function simulateStrategy(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: StrategySettings,
): StrategyResult {
  const ashare = settings.ashare
  const exits = settings.exits
  const rules: MatchRules = {
    tickSize: dec(settings.tickSize),
    // A 股：量不够时的部分成交也按申报单位的步长取整（主板 100 股）。
    qtyStep: ashare ? dec(String(ashare.lot.step)) : dec(settings.qtyStep),
    slippageTicks: settings.slippageTicks,
    limitTouchFills: false,
  }
  const slip = rules.tickSize.times(settings.slippageTicks)
  const lotMin = ashare ? num(ashare.lot.min) : rules.qtyStep
  const rate = settings.commissionPercent / 100
  const costs = { commission: 0, stamp: 0, transfer: 0, slippage: 0 }
  const blocks: StrategyResult['blocks'] = []
  // K 线按交易日递增，只累计当天的买入成交。
  let boughtToday = ZERO
  const trades: StrategyTrade[] = []
  const fills: StrategyFill[] = []
  const equity: number[] = []
  const skipped: StrategyResult['skipped'] = []
  const byBar = new Map<number, StrategyIntentInput[]>()
  for (const intent of intents) {
    if (intent.bar < 0 || intent.bar >= bars.length) continue
    const list = byBar.get(intent.bar) ?? []
    list.push(intent)
    byBar.set(intent.bar, list)
  }
  const dayList = exits?.days ?? ashare?.days
  /** 第 index 根属于第几个交易日（X4）。 */
  const dayOf = (index: number): number => (dayList ? at(dayList, index) : index)

  let cash = settings.initialCapital
  /** 带符号的持仓数量（多正空负）。 */
  let position = ZERO
  const open = new Map<number, Open>()
  let activeTrade: number | null = null
  /** 最近成交过进场的那笔，和它前面那笔。 */
  let latest: StrategyTrade | null = null
  let previous: StrategyTrade | null = null
  /** netRebalance 抵掉的钱：以前几次调仓的合计，和最近这一次的（进场分几次成交，每次重算）。 */
  let refunded = 0
  let refund: { trade: StrategyTrade; amount: number } | null = null
  let pending: Pending[] = []
  const byId = new Map<string, Pending>()
  let seq = 0
  const meter = settings.funding ? fundingMeter(bars, settings.funding) : null
  const settle = (until: number) => {
    for (const { trade, amount } of meter?.settle(until) ?? []) {
      cash += amount
      open.get(trade)!.funding += amount
    }
  }

  /** 成交额 value 要收多少手续费（S5、S12）。 */
  const feesOf = (value: number, buy: boolean) => {
    if (!ashare) return { commission: value * rate, stamp: 0, transfer: 0 }
    const { fees } = ashare
    return {
      commission: Math.max(fees.commissionMin, value * fees.commissionRate),
      stamp: buy ? 0 : value * fees.stampRate,
      transfer: value * fees.transferRate,
    }
  }
  const feeOf = (value: number, buy: boolean) => {
    const { commission, stamp, transfer } = feesOf(value, buy)
    return commission + stamp + transfer
  }
  /** 连手续费一共花 money，能买多少成交额（S4）。 */
  const affordable = (money: number): number => {
    if (!ashare) return money / (1 + rate)
    const { commissionRate, commissionMin, transferRate } = ashare.fees
    return Math.min(money / (1 + commissionRate + transferRate), (money - commissionMin) / (1 + transferRate))
  }

  const endTimes = barEnds(bars)
  const barEnd = (index: number): number => at(endTimes, index)

  /** 一定会成交、只差量的出场单：市价的。止盈是限价，成交过一部分剩下的也不一定再到价。 */
  const surely = (item: Pending) => item.role === 'exit' && !item.protective && item.order.type !== 'limit'

  /** S3：已成交的仓位加上一定会成交的委托（止损止盈没触发的、止盈剩下的不算）。 */
  const expected = (): { qty: Dec; signal: number | null } => {
    let qty = position
    let signal = activeTrade === null ? null : at(trades, activeTrade).signal
    for (const item of pending) {
      if (item.role === 'exit' && !surely(item)) continue
      const left = item.order.qty.minus(item.order.filled)
      qty = item.order.side === 'buy' ? qty.plus(left) : qty.minus(left)
      if (item.role === 'entry') signal = item.signal
    }
    return { qty, signal: qty.isZero() ? null : signal }
  }

  const submit = (
    side: Side,
    qty: Dec,
    activeFrom: number,
    role: 'entry' | 'exit',
    trade: number,
    signal: number | null,
    extra: Partial<Pending> & { type?: EngineOrder['type']; stop?: number; limit?: number } = {},
  ): Pending => {
    const { type = 'market', stop, limit, ...rest } = extra
    const item: Pending = {
      order: {
        id: String(++seq),
        side,
        type,
        qty,
        filled: ZERO,
        limit: limit === undefined ? null : num(limit),
        stop: stop === undefined ? null : num(stop),
        triggered: false,
        activeFrom,
        seq,
      },
      role,
      trade,
      signal,
      ...rest,
    }
    pending.push(item)
    byId.set(item.order.id, item)
    return item
  }

  /** X6：这笔交易开始出场了，没成交完的进场余单撤掉（量记成已成交的量，下一次过滤时去掉）。 */
  const stopEntries = (trade: number) => {
    for (const item of pending) if (item.role === 'entry' && item.trade === trade) item.order.qty = item.order.filled
    pending = pending.filter((item) => item.role !== 'entry' || item.order.filled.lt(item.order.qty))
  }

  /** 这笔交易还有没有「真的要卖」的出场单在场（信号出场、到期顺延、已触发的止损止盈）。 */
  const liveExit = (trade: number) =>
    pending.some((item) => item.role === 'exit' && item.trade === trade && !item.protective)

  /** 第 index 根收盘：把这根的意图换成下一根开盘起参与的委托（S1～S4）。 */
  const decide = (index: number) => {
    const list = byBar.get(index)
    if (!list) return
    const next = bars[index + 1]
    if (!next) {
      skipped.push({ bar: index, reason: 'last-bar' })
      return
    }
    const close = at(bars, index).close
    for (const intent of list) {
      let now = expected()
      const holding = !now.qty.isZero()
      const direction = now.qty.gt(0) ? 1 : now.qty.lt(0) ? -1 : 0
      const flatten = (exitSignal: number | null) => {
        // S3：撤掉没成交完的进场委托，只平已成交的；一点都没成交的那笔就没有了（最后按 entryBar 筛掉）。X2：止损止盈跟着撤，
        // 止盈成交过一部分的也撤：剩下的由这张市价单平，不留旧仓。
        for (const item of pending) if (item.role === 'entry') item.order.qty = item.order.filled
        pending = pending.filter((item) => item.order.filled.lt(item.order.qty) && surely(item))
        if (expected().qty.isZero() || activeTrade === null) return
        // 止损卖掉一部分、另有后买的：并成一张，一笔交易只有一张出场单。
        pending = pending.filter((item) => item.trade !== activeTrade)
        now = expected()
        at(trades, activeTrade).exitSignal = exitSignal
        submit(now.qty.gt(0) ? 'sell' : 'buy', now.qty.abs(), next.time, 'exit', activeTrade, exitSignal, {
          reason: 'signal',
        })
      }
      if (intent.kind === 'entry') {
        if (direction === intent.direction) continue
        if (ashare && intent.direction === -1) {
          skipped.push({ bar: index, reason: 'no-short' })
          continue
        }
        /** 反手先平掉手上的，那笔手续费也从权益里出。 */
        const equityLeft = () => {
          const value = position.abs().toNumber() * close
          return equityAt(close) - (value > 0 ? feeOf(value, position.lt(0)) : 0)
        }
        const want =
          intent.qty ??
          (settings.qtyType === 'fixed'
            ? settings.qtyValue
            : settings.qtyType === 'cash'
              ? settings.qtyValue / close
              : affordable((equityLeft() * settings.qtyValue) / 100) / close)
        const qty = floorLot(num(Math.min(want, ashare?.lot.max ?? Infinity)), rules.qtyStep, lotMin)
        if (qty.lte(0)) {
          skipped.push({ bar: index, reason: 'zero-qty' })
          continue
        }
        if (holding) flatten(null)
        const id = trades.length
        trades.push({
          id,
          side: intent.direction === 1 ? 'long' : 'short',
          signal: intent.signal,
          exitSignal: null,
          entryBar: -1,
          entryTime: 0,
          entryPrice: 0,
          exitBar: null,
          exitTime: null,
          exitPrice: null,
          quantity: 0,
          commission: 0,
          pnl: 0,
          maxRunup: 0,
          maxDrawdown: 0,
          open: true,
          exitReason: null,
          exitTrigger: null,
          exitDeferred: null,
          exitIntended: null,
        })
        submit(intent.direction === 1 ? 'buy' : 'sell', qty, next.time, 'entry', id, intent.signal, {
          placed: index,
        })
      } else if (holding && (intent.kind === 'closeAll' || now.signal === intent.signal)) {
        flatten(intent.kind === 'close' ? intent.signal : null)
      }
    }
  }

  const equityAt = (price: number) => cash + position.toNumber() * price

  /** time 是成交落在路径的哪一刻（结算资金费用）；记账一律记那根 K 线的开盘时刻（#3039，见下）。 */
  const apply = (item: Pending, qty: Dec, price: number, bar: number, time: number, maker: boolean) => {
    settle(time)
    const amount = qty.toNumber()
    const buy = item.order.side === 'buy'
    const value = amount * price
    const fees = feesOf(value, buy)
    const commission = fees.commission + fees.stamp + fees.transfer
    costs.commission += fees.commission
    costs.stamp += fees.stamp
    costs.transfer += fees.transfer
    if (ashare?.settlement === 'T+1' && buy) boughtToday = boughtToday.plus(qty)
    cash += buy ? -amount * price - commission : amount * price - commission
    position = buy ? position.plus(qty) : position.minus(qty)
    fills.push({
      bar,
      time: at(bars, bar).time,
      side: item.order.side,
      qty: amount,
      price,
      commission,
      trade: item.trade,
      role: item.role,
      ...(item.placed === undefined ? {} : { placed: item.placed }),
      ...(maker ? { maker } : {}),
      ...(meter ? { settledAt: time } : {}),
    })
    meter?.fill(item.trade, buy ? amount : -amount, time)
    let holding = open.get(item.trade)
    if (item.role === 'entry') {
      const trade = at(trades, item.trade)
      if (!holding) {
        previous = latest
        latest = trade
        holding = { trade, entered: ZERO, exited: ZERO, entryCost: 0, exitValue: 0, funding: 0 }
        open.set(item.trade, holding)
        activeTrade = item.trade
        trade.entryBar = bar
        trade.entryTime = at(bars, bar).time
      }
      holding.entered = holding.entered.plus(qty)
      holding.entryCost += amount * price
      trade.quantity = holding.entered.toNumber()
      trade.entryPrice = holding.entryCost / trade.quantity
      trade.commission += commission
      if (settings.netRebalance && !ashare) recount(trade, item.placed ?? bar)
    } else if (holding) {
      const { trade } = holding
      holding.exited = holding.exited.plus(qty)
      holding.exitValue += amount * price
      trade.commission += commission
      trade.exitPrice = holding.exitValue / holding.exited.toNumber()
      // X5：原因跟着让这笔平掉的那张单；推迟过的记第一次被挡的原因与原定的价。
      trade.exitReason = item.reason ?? 'signal'
      trade.exitTrigger = item.trigger ?? null
      if (item.deferred && trade.exitDeferred === null) {
        trade.exitDeferred = item.deferred
        trade.exitIntended = item.intended ?? null
      }
      if (holding.exited.gte(holding.entered)) {
        trade.exitBar = bar
        trade.exitTime = at(bars, bar).time
        trade.open = false
        const sign = trade.side === 'long' ? 1 : -1
        trade.pnl = sign * (holding.exitValue - holding.entryCost) - trade.commission + holding.funding
        open.delete(item.trade)
        if (activeTrade === item.trade) activeTrade = null
      }
    }
  }

  /** 不经撮合、按给定的价平掉 qty（到期、强平）。 */
  const exitNow = (trade: number, qty: Dec, price: number, bar: number, time: number, reason: ExitReason) => {
    const order: EngineOrder = {
      id: `${reason}:${bar}`,
      side: position.gt(0) ? 'sell' : 'buy',
      type: 'market',
      qty,
      filled: qty,
      limit: null,
      stop: null,
      triggered: false,
      activeFrom: at(bars, bar).time,
      seq: ++seq,
    }
    apply({ order, role: 'exit', trade, signal: null, reason }, qty, price, bar, time, false)
  }

  /** 调仓的补进场成交了：重算这次抵掉多少。 */
  const recount = (trade: StrategyTrade, placed: number) => {
    if (!previous || !rejoins(previous, trade, placed)) return
    if (refund?.trade !== trade) {
      refunded += refund?.amount ?? 0
      refund = { trade, amount: 0 }
    }
    const before = previous.id
    const { price, fee, charges } = refundOf(
      bars,
      legOf(before, 'exit', placed),
      legOf(trade.id, 'entry', placed),
      settings.funding,
      trade.id,
    )
    refund.amount = price + fee + charges.reduce((sum, charge) => sum + charge.amount, 0)
  }
  /** 编号是 trade 的那笔里，role 这一边在 after 那根以后的成交。成交按时间排，从后往前找。 */
  const legOf = (trade: number, role: 'entry' | 'exit', after: number): StrategyFill[] => {
    const leg: StrategyFill[] = []
    for (let at = fills.length - 1; at >= 0; at--) {
      const fill = fills[at]!
      if (fill.trade < trade || fill.bar <= after) break
      if (fill.trade === trade && fill.role === role) leg.push(fill)
    }
    return leg.reverse()
  }
  /**
   * 调仓走到一半：平掉的里面有 qty 要由 entry 补回来，照净变化算它一直拿着（S15）。
   * exit 是旧仓还没平完的那张；没在调仓、已经补齐都是 null。
   */
  const rejoining = (): { entry: Pending; exit: Pending | null; exits: StrategyFill[]; qty: Dec } | null => {
    if (!settings.netRebalance || ashare) return null
    const entry = pending.find((item) => item.role === 'entry' && item.placed !== undefined)
    const next = entry && at(trades, entry.trade)
    const before = latest === next ? previous : latest
    if (!entry || !next || !before || entry.order.filled.gte(entry.order.qty)) return null
    const placed = entry.placed!
    const exit =
      pending.find((item) => item.trade === before.id && surely(item) && item.order.filled.lt(item.order.qty)) ?? null
    // 还没平完的那笔当它这就平完：平完以后算不算调仓。
    const closed = exit ? { ...before, exitReason: exit.reason ?? 'signal', exitBar: placed + 1 } : before
    if (!rejoins(closed, next, placed)) return null
    const left = exit ? exit.order.qty.minus(exit.order.filled) : ZERO
    // 旧仓剩余量已覆盖整张新单时，已平的部分不用补回。
    if (left.gte(entry.order.qty)) return null
    const exits = legOf(before.id, 'exit', placed)
    if (exits.length === 0) return null
    const sold = exits.reduce((sum, fill) => sum.plus(fill.qty), ZERO)
    const both = D.min(sold.plus(left), entry.order.qty)
    const qty = both.minus(left).minus(D.min(sold, entry.order.filled))
    return qty.gt(0) ? { entry, exit, exits, qty } : null
  }

  /** 本金的十亿分之一以内算到 0：钱是浮点数加出来的，会剩一点误差。 */
  const dust = settings.initialCapital * 1e-9
  let ruined: StrategyResult['ruined']
  const money = () => cash + refunded + (refund?.amount ?? 0)
  type Book = { money: number; size: number }
  /** 强平看的账：钱和仓位。调仓走到一半的，当补进场的已经成交：买卖价差和手续费都会抵掉，所以按什么价补都一样。 */
  const bookAt = (time: number): Book => {
    const size = position.toNumber()
    const hold = rejoining()
    if (!hold) return { money: money(), size }
    const { side } = hold.entry.order
    const { trade } = hold.entry
    const qty = hold.qty.toNumber()
    const rest: StrategyFill = { bar: 0, time, side, qty, price: 0, commission: 0, trade, role: 'entry' }
    const entries = [...legOf(trade, 'entry', hold.entry.placed!), rest]
    const { price, fee, charges } = refundOf(bars, hold.exits, entries, settings.funding, trade)
    const already = refund?.trade.id === trade ? refund.amount : 0
    const back = price + fee + charges.reduce((sum, charge) => sum + charge.amount, 0) - already
    return { money: money() + back, size: size + (side === 'buy' ? qty : -qty) }
  }
  /** 按 price 全平，账上还剩多少（S15）。 */
  const closeout = ({ money, size }: Book, price: number): number => {
    const value = size * price
    return money + value - (value === 0 ? 0 : feeOf(Math.abs(value), value < 0))
  }
  /** 平掉正好剩 0 的价。 */
  const ruinPrice = ({ money, size: signed }: Book): number => {
    const owed = -money
    const size = Math.abs(signed)
    if (signed < 0) return -owed / (1 + rate) / size
    if (!ashare) return owed / (1 - rate) / size
    const { commissionRate, commissionMin, stampRate, transferRate } = ashare.fees
    const value = owed / (1 - commissionRate - stampRate - transferRate)
    const least = (owed + commissionMin) / (1 - stampRate - transferRate)
    return Math.max(value, least) / size
  }
  /** 全平、撤单、停在这里。 */
  const ruin = (price: number, bar: number, time: number) => {
    // 调仓走到一半：旧仓平完、补进场的补上，都按这个价，再一起平掉；多出来的一买一卖 netRebalance 会抵掉。
    const hold = rejoining()
    if (hold) {
      const left = hold.exit ? hold.exit.order.qty.minus(hold.exit.order.filled) : ZERO
      const back = hold.qty.plus(left)
      costs.slippage += slip.times(left.plus(back)).toNumber()
      if (hold.exit) apply(hold.exit, left, price, bar, time, false)
      apply(hold.entry, back, price, bar, time, false)
    }
    pending = []
    for (const [id, { entered, exited }] of open) exitNow(id, entered.minus(exited), price, bar, time, 'ruined')
    const left = money()
    const short = left < -dust ? -left : 0
    const last = fills.at(-1)
    // 亏过头的不记到账户，也就不记到这笔的盈亏里：各笔加起来正好是本金。
    if (last) at(trades, last.trade).pnl += short
    ruined = { bar, short }
  }

  /** X1：给在场的那笔交易挂上（或按新均价改）止损、止盈；X2 有真要卖的出场单时不挂。返回这次新挂的。 */
  const protect = (index: number): Pending[] => {
    if (!exits || activeTrade === null) return []
    const holding = open.get(activeTrade)
    if (!holding) return []
    const left = holding.entered.minus(holding.exited)
    const tradeId = activeTrade
    if (left.lte(0) || liveExit(tradeId)) {
      pending = pending.filter((item) => !item.protective)
      return []
    }
    const { trade } = holding
    const sign = trade.side === 'long' ? 1 : -1
    const side: Side = trade.side === 'long' ? 'sell' : 'buy'
    const added: Pending[] = []
    const lines: [ExitReason, number | null, number][] = [
      ['stop-loss', exits.stopLossPercent, -1],
      ['take-profit', exits.takeProfitPercent, 1],
    ]
    for (const [reason, percent, direction] of lines) {
      if (percent === null || !(percent > 0)) continue
      const current = pending.find((item) => item.protective && item.trade === tradeId && item.reason === reason)
      if (current) {
        current.order.qty = current.order.filled.plus(left)
        if (current.basis === trade.entryPrice) continue
      }
      const line = exitLine(trade.entryPrice, sign * direction * percent, rules.tickSize)
      if (current) {
        current.basis = trade.entryPrice
        if (reason === 'stop-loss') current.order.stop = num(line)
        else current.order.limit = num(line)
        current.trigger = line
        continue
      }
      added.push(
        submit(side, left, at(bars, index).time, 'exit', tradeId, null, {
          reason,
          protective: true,
          basis: trade.entryPrice,
          trigger: line,
          ...(reason === 'stop-loss' ? { type: 'stop', stop: line } : { type: 'limit', limit: line }),
        }),
      )
    }
    return added
  }

  const fired = (item: Pending) => item.protective === true && (item.order.triggered || item.order.filled.gt(0))
  /** 止损止盈触发了或开始成交：不再是「挂着的保护单」，另一张撤掉（一个触发，另一个就没用了）。 */
  const settleProtection = () => {
    if (pending.length === 0) return
    const live = pending.filter(fired)
    for (const item of live) {
      item.protective = false
      stopEntries(item.trade)
    }
    const done = new Set(live.map((item) => item.trade))
    pending = pending.filter(
      (item) =>
        !(item.protective && done.has(item.trade)) &&
        // 平掉了的交易：剩下的出场单都撤掉
        !(item.role === 'exit' && !open.has(item.trade) && trades[item.trade]?.entryBar !== -1),
    )
  }

  bars.forEach((raw, index) => {
    if (ruined) {
      equity.push(0)
      return
    }
    const limit = ashare?.limits[index] ?? null
    if (ashare && limit && raw.open >= limit.up) {
      // S9：开盘在涨停价上，这一根要成交的进场买单撤掉。
      let cancelled = false
      for (const item of pending)
        if (item.role === 'entry' && item.order.side === 'buy' && raw.time >= item.order.activeFrom) {
          item.order.qty = item.order.filled
          cancelled = true
        }
      if (cancelled) {
        skipped.push({ bar: index, reason: 'limit-up' })
        pending = pending.filter((item) => item.order.filled.lt(item.order.qty))
      }
    }
    const downOpen = ashare !== undefined && limit !== null && raw.open <= limit.down
    const day = dayOf(index)
    if (!boughtToday.isZero() && index > 0 && day !== dayOf(index - 1)) boughtToday = ZERO
    // 空仓且没有委托时，价格路径不会改变权益。资金费历史仍须走到收盘，收盘信号照常下单。
    if (pending.length === 0 && open.size === 0 && position.isZero() && money() > dust) {
      settle(barEnd(index) - 1)
      equity.push(equityAt(raw.close))
      decide(index)
      return
    }
    const { bar, points } = prepareBar(raw, barEnd(index))
    let flagged = false
    const block = (reason: ExitDeferral) => {
      if (!flagged) blocks.push({ bar: index, reason })
      flagged = true
    }
    /** 这一根被挡下、还没触发的保护单（撮合不判它们的触发，X3 在撮合以后自己判）。 */
    const held = new Set<Pending>()

    const legs = freshLegs(points)
    const matcher = barMatcher(bar, rules, legs)
    /** 这一根进场最后一次成交在第几个路径点（没有是 -1）。 */
    let entryLeg = -1

    // S15：现在走到路径的哪里。from → to 是这一段，cursor 是走到的价，clock 是走到的时刻。
    let leg = { from: raw.open, to: raw.open, start: raw.time, end: raw.time }
    let cursor = raw.open
    let clock = raw.time
    // 开盘、成交和资金费结算后更新账。两次更新之间只变价格，不必重算调仓抵扣。
    let book: Book | undefined
    const check = () => {
      if (ruined) return
      book = bookAt(clock)
      if (closeout(book, cursor) <= dust) ruin(cursor, index, clock)
    }
    const move = (to: number) => {
      const { from, start, end } = leg
      if ((to - cursor) * (leg.to - from) <= 0) return
      book ??= bookAt(clock)
      if (book.size * (to - cursor) < 0 && closeout(book, to) <= dust) {
        const price = Math.min(Math.max(ruinPrice(book), Math.min(cursor, to)), Math.max(cursor, to))
        const when = start + Math.floor(((price - from) / (leg.to - from)) * (end - start))
        const due = meter?.due(end) ?? null
        ruin(price, index, Math.max(clock, due === null ? when : Math.min(when, due - 1)))
      } else cursor = to
    }
    /** 沿这一段走到 to，路上到期的资金费到时候就收付；返回账还在不在。 */
    const walk = (to: number): boolean => {
      const { from, start, end } = leg
      for (;;) {
        const due = ruined ? null : (meter?.due(end) ?? null)
        if (due === null) break
        const price = end > start ? from + ((leg.to - from) * Math.max(0, due - start)) / (end - start) : from
        if ((price - to) * (leg.to - from) > 0) break
        move(price)
        if (ruined) break
        clock = Math.max(clock, due)
        settle(due)
        check()
      }
      if (!ruined) move(to)
      return !ruined
    }

    /** 开始撮合一批委托时算一次额度。late 是这一根中途才挂上的：前一批还在成交，能平多少看当时手上的。 */
    const roomOf = (late: boolean) => {
      // S10、S11：出场卖单这一根能卖多少。
      let sellable = ashare?.settlement === 'T+1' ? availableToSell(position, boughtToday, ashare.settlement) : null
      /** 保护单与平仓单这一根合起来最多卖掉手上的（止损和止盈不会都成交）。 */
      const before = position.abs()
      let closed = ZERO
      const closable = ({ side }: EngineOrder) => {
        const held = !late ? before : (side === 'sell' ? position.plus(closed) : position.minus(closed)).abs()
        return held.minus(closed)
      }
      const room = (order: EngineOrder): Dec => {
        const item = byId.get(order.id)!
        let left = order.qty.minus(order.filled)
        if (item.role === 'exit') left = D.min(left, closable(order))
        if (!ashare || order.side !== 'sell' || position.lte(0)) return left
        const reason: ExitDeferral | null = downOpen
          ? 'limit-down'
          : sellable !== null && sellable.lt(left)
            ? 't1'
            : null
        if (reason === null) return left
        if (item.protective) {
          // 还没触发的保护单：不算「被挡」，撮合以后看这一根有没有到线（X3）。
          held.add(item)
          return ZERO
        }
        block(reason)
        if (!item.deferred) {
          item.deferred = reason
          item.intended = item.trigger ?? raw.open
        }
        if (reason === 'limit-down') return ZERO
        return sellable!.gt(0) ? sellable! : ZERO
      }
      const used = (item: Pending, qty: Dec) => {
        if (item.role === 'exit') closed = closed.plus(qty)
        if (sellable !== null && item.order.side === 'sell') sellable = sellable.minus(qty)
      }
      return { room, used }
    }
    /** S16：A 股每笔买多少看剩下的现金连手续费够不够，不够的撤掉。 */
    const clip = (order: EngineOrder, qty: Dec, price: Dec): Dec => {
      if (!ashare || order.side !== 'buy') return qty
      const paid = (limit ? D.min(price, num(limit.up)) : price).toNumber()
      // 起报量只约束新单，同一张单部分成交后按步长续撮合。
      const most = floorLot(num(affordable(cash) / paid), rules.qtyStep, order.filled.isZero() ? lotMin : rules.qtyStep)
      if (most.gte(qty)) return qty
      order.qty = order.filled.plus(most)
      skipped.push({ bar: index, reason: 'no-cash' })
      return most
    }
    const queueOf = (list: readonly Pending[]) =>
      matcher.queueOf(
        list.map((item) => item.order),
        (order) => {
          const item = byId.get(order.id)!
          return item.protective
            ? pending
                .filter((other) => other !== item && other.protective && other.trade === item.trade)
                .map((o) => o.order)
            : []
        },
      )
    const settlePending = () => {
      // 先看哪张保护单触发过，再去掉成交完的：不然它一次卖完时，另一张还当自己挂着。
      settleProtection()
      pending = pending.filter((item) => item.order.filled.lt(item.order.qty))
    }

    protect(index)
    const batchOf = (list: readonly Pending[], late: boolean) => ({ queue: queueOf(list), quota: roomOf(late) })
    type Batch = ReturnType<typeof batchOf>
    const batches = [batchOf(pending, false)]
    /** 这一根才挂上的保护单。 */
    let fresh: Pending[] = []
    const onFill = (fill: EngineFill, k: number, { quota }: Batch) => {
      const item = byId.get(fill.orderId)!
      quota.used(item, fill.qty)
      if (item.role === 'exit') stopEntries(item.trade)
      else entryLeg = k
      const buy = item.order.side === 'buy'
      // S13：滑点封顶在涨跌停价；滑点成本按封顶以后的价算。
      let price = fill.price
      let worse = fill.liquidity === 'taker' ? slip : ZERO
      if (limit) {
        const base = buy ? price.minus(worse) : price.plus(worse)
        price = buy ? D.min(price, num(limit.up)) : D.max(price, num(limit.down))
        worse = buy ? price.minus(base) : base.minus(price)
      }
      if (worse.gt(0)) costs.slippage += worse.times(fill.qty).toNumber()
      // 成交时刻记成交的那根 K 线的时刻（#3039）：路径点的时刻（开盘后三分之一根、收盘前一毫秒）只是估算路径的内部刻度，
      // 日线上会露成 16:00、23:59:59；进场、止损、到期都按「哪一根」记，跟图上的成交标记同一口径。
      apply(item, fill.qty, price.toNumber(), index, fill.time, fill.liquidity === 'maker')
      clock = Math.max(clock, fill.time)
      check()
    }
    /** 进场的量不会再有了，手上却没有出场单：这一根才进场的，或者原来那张只管它挂上时的量、已经走完（X6）。 */
    const bare = (k: number) =>
      exits !== undefined &&
      activeTrade !== null &&
      !pending.some((item) => {
        const left = item.order.qty.minus(item.order.filled)
        if (item.role === 'entry') return matcher.fillableAfter(k, left)
        return item.trade === activeTrade && left.gt(0) && !(item.protective && !fired(item) && pending.some(fired))
      })
    const prices = { O: raw.open, H: raw.high, L: raw.low, C: raw.close }
    for (const [k, { price, time, leg: pointName }] of legs.entries()) {
      leg = { from: leg.to, to: prices[pointName], start: leg.end, end: time }
      cursor = leg.from
      if (k === 0) {
        walk(cursor)
        check()
      }
      if (ruined) break
      const step = (at: number, batch: Batch) =>
        matcher.step(at, batch.queue, {
          room: batch.quota.room,
          before: (point) => walk(point === price ? leg.to : point.toNumber()),
          clip,
          onFill: (fill) => onFill(fill, at, batch),
        })
      for (const batch of batches) if (!ruined) step(k, batch)
      if (!walk(leg.to)) break
      // T+0 的品种当根就能止损；T+1 的挡下，X3 判。
      if (batches.length === 1 && bare(k)) {
        settlePending()
        fresh = protect(index)
        const batch = batchOf(fresh, true)
        batches.push(batch)
        // 补进来的那部分从它进场以后的路径点算起。
        for (let past = entryLeg + 1; past <= k && !ruined; past++) step(past, batch)
      }
    }
    if (ruined) {
      equity.push(0)
      return
    }
    settlePending()
    protect(index)

    // X3：被挡下的保护单这一根到了线：记成已触发、改市价，下一根能卖时开盘卖；止损先于止盈。
    const touched = [...held]
      .filter((item) => item.protective && pending.includes(item))
      .filter((item) => {
        const line = item.trigger!
        const long = item.order.side === 'sell'
        // 这一根才挂的只看进场那个路径点及以后（X6），之前就在的看整根。
        const seen = fresh.includes(item) ? legs.slice(Math.max(entryLeg, 0)).map((leg) => leg.price.toNumber()) : null
        const low = seen ? Math.min(...seen) : raw.low
        const high = seen ? Math.max(...seen) : raw.high
        return item.reason === 'stop-loss' ? (long ? low <= line : high >= line) : long ? high > line : low < line
      })
      .sort((a, b) => Number(b.reason === 'stop-loss') - Number(a.reason === 'stop-loss'))
    const first = touched[0]
    if (first) {
      const reason: ExitDeferral = downOpen ? 'limit-down' : 't1'
      first.order.type = 'market'
      first.order.triggered = true
      first.order.activeFrom = barEnd(index)
      first.deferred = reason
      first.intended = first.trigger
      block(reason)
      stopEntries(first.trade)
      settleProtection()
    }

    /** 按这一根的收盘价（加滑点）平掉。 */
    const sellAtClose = (tradeId: number, qty: Dec, reason: ExitReason) => {
      const long = position.gt(0)
      const close = num(raw.close)
      let price = long ? close.minus(slip) : close.plus(slip)
      if (limit) price = long ? D.max(price, num(limit.down)) : D.min(price, num(limit.up))
      const worse = long ? close.minus(price) : price.minus(close)
      if (worse.gt(0)) costs.slippage += worse.times(qty).toNumber()
      // 落在收盘那个路径点上，跟 barPath 的 C 同一毫秒。
      exitNow(tradeId, qty, price.toNumber(), index, bar.end - 1, reason)
    }

    // X4：到期按收盘价卖；收盘在跌停价上封死就顺延到下一根开盘。
    if (exits?.maxHoldDays && activeTrade !== null) {
      const holding = open.get(activeTrade)
      const lastOfDay = (dayList ? dayList[index + 1] : index + 1) !== day
      const leaving = pending.some((item) => item.trade === activeTrade && surely(item))
      if (holding && lastOfDay && !leaving && day - dayOf(holding.trade.entryBar) >= exits.maxHoldDays) {
        const tradeId = activeTrade
        const long = holding.trade.side === 'long'
        let qty = holding.entered.minus(holding.exited)
        if (ashare && long) qty = D.min(qty, availableToSell(position, boughtToday, ashare.settlement))
        pending = pending.filter((item) => item.role !== 'exit' || item.trade !== tradeId)
        stopEntries(tradeId)
        const sealed = ashare !== undefined && limit !== null && long && raw.close <= limit.down
        const next = bars[index + 1]
        if (sealed || qty.lte(0)) {
          const reason: ExitDeferral = sealed ? 'limit-down' : 't1'
          block(reason)
          if (next)
            submit(long ? 'sell' : 'buy', holding.entered.minus(holding.exited), next.time, 'exit', tradeId, null, {
              reason: 'max-hold',
              deferred: reason,
              intended: raw.close,
            })
        } else {
          sellAtClose(tradeId, qty, 'max-hold')
          settleProtection()
          check()
        }
      }
    }

    // S6：持仓期间每根的浮盈浮亏极值。
    for (const holding of open.values()) {
      const { trade } = holding
      const qty = holding.entered.minus(holding.exited).toNumber()
      const sign = trade.side === 'long' ? 1 : -1
      const best = sign * ((trade.side === 'long' ? raw.high : raw.low) - trade.entryPrice) * qty
      const worst = sign * ((trade.side === 'long' ? raw.low : raw.high) - trade.entryPrice) * qty
      trade.maxRunup = Math.max(trade.maxRunup, best)
      trade.maxDrawdown = Math.min(trade.maxDrawdown, worst)
    }
    settle(bar.end - 1)
    check()
    equity.push(ruined ? 0 : equityAt(raw.close))
    if (!ruined) decide(index)
  })

  if (pending.some((item) => !item.protective) && bars.length > 0)
    skipped.push({ bar: bars.length - 1, reason: 'unfilled' })
  // S7：未平交易按最后一根收盘价计；从未成交的委托不算交易。
  const last = bars.at(-1)
  if (last) {
    for (const final of open.values()) {
      const { trade } = final
      const qty = final.entered.minus(final.exited).toNumber()
      const sign = trade.side === 'long' ? 1 : -1
      trade.pnl =
        sign * (last.close - trade.entryPrice) * qty +
        sign * (final.exitValue - trade.entryPrice * final.exited.toNumber()) -
        trade.commission +
        final.funding
    }
  }
  const filled = trades.filter((trade) => trade.entryBar >= 0)
  const renumber = new Map(filled.map((trade, at) => [trade.id, at]))
  for (const fill of fills) fill.trade = renumber.get(fill.trade) ?? fill.trade
  filled.forEach((trade, at) => (trade.id = at))
  const funding = meter?.finish(bars.length > 0 ? barEnd(bars.length - 1) : 0)
  if (funding?.kind === 'ok') for (const item of funding.charges) item.trade = renumber.get(item.trade) ?? item.trade
  return {
    trades: filled,
    fills,
    equity,
    skipped,
    blocks,
    costs,
    ...(funding ? { funding } : {}),
    ...(ruined ? { ruined } : {}),
  }
}

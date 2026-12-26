// SPDX-License-Identifier: AGPL-3.0-only
import { dec, D, ZERO, type Dec, type Side } from '@katanaview/ledger'
import { barPath, matchBar, type BarPrint, type BarProgress, type EngineOrder, type MatchRules } from './matching.ts'
import { at } from './at.ts'
import { barEnds, fundingMeter, type FundingResult, type FundingSettings } from './funding.ts'

// 脚本策略的成交（决策记录 2026-11-15「脚本策略接口」）：脚本只交「意图序列」（第几根、进 / 平 / 全平、信号号、方向、数量），
// 这里把意图换成市价委托，交给回放撮合的 K 线估算（matching.ts 的 matchBar，决策记录 0032 的 B1、B2）成交，不另写撮合规则。
// 不碰台账与网关：这是研究用的模拟，不是账户（产品底线「fixture、模拟、回放、实盘账户不得混为一个模式」）。
// 规矩（照 Pine 的默认，只读概念、不抄代码，Pine v6 参考手册 strategy()，待核对）：
//  S1. 一个净仓位（Pine 默认 pyramiding = 1）：同向再进忽略；反向进场先平再开（Pine 的 strategy.entry 反手）。
//  S2. 第 i 根收盘时的意图，委托的 activeFrom 是第 i+1 根的开盘时刻，按 B1 从第 i+1 根起参与，市价从开盘价起吃量（B2，
//      Pine 默认 process_orders_on_close = false 也是下一根开盘成交）。最后一根的意图没有下一根，不成交。
//  S3. 判断「同向」「有没有仓位」看的是已成交的仓位加上还没成交完的委托（量不够时委托跨根成交，意图按它成交完以后的仓位算）。
//      要平仓或反手时，先撤掉还没成交完的进场委托（剩下的量不再买），只平已成交的那部分；在场的委托因此最多是一张出场加一张进场，
//      量一直是 0 的数据源上也不会越积越多。跟 Pine 的差别（推测，待核对）：同一根里先 entry 再 close，这里进场直接撤掉，
//      Pine 的 strategy.close 只平已有的仓位、进场单下一根照样成交。到最后一根还没成交完的委托记进 skipped（unfilled），报告写原因。
//  S4. 数量：fixed 是 qty_value；percent_of_equity 是 权益 × 百分比 ÷ 信号那根的收盘价；cash 是 金额 ÷ 收盘价。脚本给了正数就用脚本的。按数量步长向下取整，取整成 0 的进场不下单。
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
//  S15. 给了 settings.halt：那一根按给定的价强平，不加滑点，后面的意图不再下单（哪一根、什么价由 backtest-run.ts 找）。
//      when 是 open：带进这一根的仓位，在这根别的委托之前就平掉；close：这一根新进的也算上，止损止盈都轮不到。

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

/** ruined 是本金亏光，停在那一根（S15）。 */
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
  /** 亏光停在第几根、按什么价强平（S15）。 */
  halt?: { bar: number; price: number; when: 'open' | 'close' }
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
  skipped: { bar: number; reason: 'zero-qty' | 'last-bar' | 'unfilled' | 'limit-up' | 'no-short' }[]
  /** A 股约束拦下的出场（这一根没卖成、留到下一根）：跌停卖不掉、T+1 当天不能卖；没给 ashare 时是空的。 */
  blocks: { bar: number; reason: 'limit-down' | 't1' }[]
  /** 手续费的三个部分（合计 = 各笔交易手续费之和）：佣金、印花税、过户费；没给 ashare 时印花税与过户费是 0。
   * slippage 是滑点让成交价变差的金额（不在手续费里，已经算在成交价里；涨跌停封掉的部分不算，S13）。 */
  costs: { commission: number; stamp: number; transfer: number; slippage: number }
  /** 给了资金费历史才有：已经算进权益与每笔的净盈亏。 */
  funding?: FundingResult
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

const num = (value: number): Dec => dec(String(value))

const floorTo = (value: number, step: Dec): Dec => {
  const amount = num(value)
  return step.isZero() ? amount : amount.div(step).integerValue(D.ROUND_FLOOR).times(step)
}

/** 按 A 股申报单位取整：不到 min 是 0，超过 min 的部分按 step 向下取整，再削到 max。 */
const lotFloor = (value: number, lot: AshareSettings['lot']): Dec => {
  if (value < lot.min) return ZERO
  const amount = num(value).minus(lot.min)
  const rounded = amount.div(lot.step).integerValue(D.ROUND_FLOOR).times(lot.step).plus(lot.min)
  return lot.max !== undefined && rounded.gt(lot.max) ? num(lot.max) : rounded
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
  const step = dec(settings.qtyStep)
  const rate = settings.commissionPercent / 100
  const costs = { commission: 0, stamp: 0, transfer: 0, slippage: 0 }
  const blocks: StrategyResult['blocks'] = []
  /** 当天（日序号）此前几根里买入成交的数量，T+1 用。 */
  const bought = new Map<number, number>()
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

  const endTimes = barEnds(bars)
  const barEnd = (index: number): number => at(endTimes, index)

  /** S3：已成交的仓位加上还没成交完的委托（还没触发的止损止盈不算）。 */
  const expected = (): { qty: Dec; signal: number | null } => {
    let qty = position
    let signal = activeTrade === null ? null : at(trades, activeTrade).signal
    for (const item of pending) {
      if (item.protective) continue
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
        // S3：撤掉没成交完的进场委托，只平已成交的；一点都没成交的那笔就没有了（最后按 entryBar 筛掉）。X2：没触发的止损止盈一起撤。
        for (const item of pending) if (item.role === 'entry') item.order.qty = item.order.filled
        pending = pending.filter((item) => item.order.filled.lt(item.order.qty) && !item.protective)
        now = expected()
        if (now.qty.isZero()) return
        if (activeTrade === null) return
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
        const want =
          intent.qty ??
          (settings.qtyType === 'fixed'
            ? settings.qtyValue
            : settings.qtyType === 'cash'
              ? settings.qtyValue / close
              : (equityAt(close) * settings.qtyValue) / 100 / close)
        const qty = ashare ? lotFloor(want, ashare.lot) : floorTo(want, step)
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
    let commission: number
    if (ashare) {
      const { fees } = ashare
      const broker = Math.max(fees.commissionMin, value * fees.commissionRate)
      const stamp = buy ? 0 : value * fees.stampRate
      const transfer = value * fees.transferRate
      costs.commission += broker
      costs.stamp += stamp
      costs.transfer += transfer
      commission = broker + stamp + transfer
      if (buy) bought.set(dayOf(bar), (bought.get(dayOf(bar)) ?? 0) + amount)
    } else {
      commission = value * rate
      costs.commission += commission
    }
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

  /** S15。 */
  const liquidate = (price: number, bar: number, time: number) => {
    if (activeTrade !== null && !position.isZero()) exitNow(activeTrade, position.abs(), price, bar, time, 'ruined')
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
      const line = exitLine(trade.entryPrice, sign * direction * percent, rules.tickSize)
      const current = pending.find((item) => item.protective && item.trade === tradeId && item.reason === reason)
      if (current) {
        current.order.qty = current.order.filled.plus(left)
        if (reason === 'stop-loss') current.order.stop = num(line)
        else current.order.limit = num(line)
        current.trigger = line
        continue
      }
      added.push(
        submit(side, left, at(bars, index).time, 'exit', tradeId, null, {
          reason,
          protective: true,
          trigger: line,
          ...(reason === 'stop-loss' ? { type: 'stop', stop: line } : { type: 'limit', limit: line }),
        }),
      )
    }
    return added
  }

  /** 止损止盈触发了或开始成交：不再是「挂着的保护单」，另一张撤掉（一个触发，另一个就没用了）。 */
  const settleProtection = () => {
    const fired = pending.filter((item) => item.protective && (item.order.triggered || item.order.filled.gt(0)))
    for (const item of fired) {
      item.protective = false
      stopEntries(item.trade)
    }
    const done = new Set(fired.map((item) => item.trade))
    pending = pending.filter(
      (item) =>
        !(item.protective && done.has(item.trade)) &&
        // 平掉了的交易：剩下的出场单都撤掉
        !(item.role === 'exit' && !open.has(item.trade) && trades[item.trade]?.entryBar !== -1),
    )
  }

  const { halt } = settings
  bars.forEach((raw, index) => {
    const halting = index === halt?.bar
    const bar: BarPrint = {
      time: raw.time,
      end: barEnd(index),
      open: num(raw.open),
      high: num(raw.high),
      low: num(raw.low),
      close: num(raw.close),
      volume: num(raw.volume),
    }
    const limit = ashare?.limits[index] ?? null
    if (halting) {
      pending = halt.when === 'open' ? [] : pending.filter((item) => !item.protective)
      if (halt.when === 'open') liquidate(halt.price, index, raw.time)
    }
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
    let flagged = false
    const block = (reason: ExitDeferral) => {
      if (!flagged) blocks.push({ bar: index, reason })
      flagged = true
    }
    /** 这一根被挡下、还没触发的保护单（撮合不判它们的触发，X3 在撮合以后自己判）。 */
    const held = new Set<Pending>()

    // B9 / X6：这一根的路径进度，两次撮合共用（第二次只从进场最后一次成交之后的路径点起）。
    const legs = barPath(bar)
    const progress: BarProgress = { available: legs.map((leg) => leg.amount), from: 0 }
    /** 这一根进场最后一次成交在第几个路径点（没有是 -1）。 */
    let entryLeg = -1
    const match = (list: Pending[]) => {
      if (list.length === 0) return
      // S10、S11：出场卖单这一根能卖多少。
      let sellable = ashare?.settlement === 'T+1' ? position.minus(num(bought.get(day) ?? 0)) : null
      /** 保护单与平仓单这一根合起来最多卖掉手上的（止损和止盈不会都成交）。 */
      let closable = position.abs()
      const room = (order: EngineOrder): Dec => {
        const item = byId.get(order.id)!
        let left = order.qty.minus(order.filled)
        if (item.role === 'exit') left = D.min(left, closable)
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
      const matched = matchBar(
        list.map((item) => item.order),
        bar,
        rules,
        room,
        (order) => {
          const item = byId.get(order.id)!
          return item.protective
            ? pending
                .filter((other) => other !== item && other.protective && other.trade === item.trade)
                .map((o) => o.order)
            : []
        },
        (order, qty) => {
          const item = byId.get(order.id)!
          if (item.role === 'exit') {
            closable = closable.minus(qty)
            stopEntries(item.trade)
          }
          if (sellable !== null && order.side === 'sell') sellable = sellable.minus(qty)
        },
        progress,
      )
      for (const fill of matched) {
        const item = byId.get(fill.orderId)!
        if (item.role === 'entry')
          entryLeg = Math.max(
            entryLeg,
            legs.findIndex((leg) => leg.time === fill.time),
          )
        const buy = item.order.side === 'buy'
        // S13：滑点封顶在涨跌停价；滑点成本按封顶以后的价算。
        let price = fill.price
        const base = fill.liquidity === 'taker' ? (buy ? price.minus(slip) : price.plus(slip)) : price
        if (limit) price = buy ? D.min(price, num(limit.up)) : D.max(price, num(limit.down))
        const worse = buy ? price.minus(base) : base.minus(price)
        if (worse.gt(0)) costs.slippage += worse.times(fill.qty).toNumber()
        // 成交时刻记成交的那根 K 线的时刻（#3039）：路径点的时刻（开盘后三分之一根、收盘前一毫秒）只是估算路径的内部刻度，
        // 日线上会露成 16:00、23:59:59；进场、止损、到期都按「哪一根」记，跟图上的成交标记同一口径。
        apply(item, fill.qty, price.toNumber(), index, fill.time, fill.liquidity === 'maker')
      }
      pending = pending.filter((item) => item.order.filled.lt(item.order.qty))
      settleProtection()
    }

    if (!halting) protect(index)
    match([...pending])
    // 这一根才进场的：保护单从进场以后起算，只用进场之后的路径点与剩下的量再撮合（X6；T+0 的品种当根就能止损；T+1 的挡下，X3 判）。
    const fresh = halting ? [] : protect(index)
    progress.from = entryLeg + 1
    match(fresh)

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
      // 样本内只给前一段 K 线，日期还是整段的：切在一天中间时，那一根不是当天最后一根。
      const lastOfDay = (dayList ? dayList[index + 1] : index + 1) !== day
      if (holding && lastOfDay && !liveExit(activeTrade) && day - dayOf(holding.trade.entryBar) >= exits.maxHoldDays) {
        const tradeId = activeTrade
        const long = holding.trade.side === 'long'
        let qty = holding.entered.minus(holding.exited)
        if (ashare?.settlement === 'T+1' && long) qty = D.min(qty, position.minus(num(bought.get(day) ?? 0)))
        pending = pending.filter((item) => !(item.protective && item.trade === tradeId))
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
    if (halting) {
      pending = []
      liquidate(halt.price, index, bar.end - 1)
    }
    equity.push(equityAt(raw.close))
    if (index < (halt?.bar ?? Number.POSITIVE_INFINITY)) decide(index)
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
  return { trades: filled, fills, equity, skipped, blocks, costs, ...(funding ? { funding } : {}) }
}

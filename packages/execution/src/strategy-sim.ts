// SPDX-License-Identifier: AGPL-3.0-only
import { dec, D, ZERO, type Dec, type Side } from '@katanaview/ledger'
import { matchBar, type BarPrint, type EngineOrder, type MatchRules } from './matching.ts'
import { at } from './at.ts'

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
  /** 净盈亏（已扣手续费）；未平的按最后一根收盘价计。 */
  pnl: number
  maxRunup: number
  maxDrawdown: number
  open: boolean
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
  /** 手续费的三个部分（合计 = 各笔交易手续费之和）：佣金、印花税、过户费；没给 ashare 时印花税与过户费是 0。 */
  costs: { commission: number; stamp: number; transfer: number }
}

type Pending = { order: EngineOrder; role: 'entry' | 'exit'; trade: number; signal: number | null }

type Open = {
  trade: StrategyTrade
  /** 已进场的数量、已出场的数量（Dec，按步长成交）。 */
  entered: Dec
  exited: Dec
  entryCost: number
  exitValue: number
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

export function simulateStrategy(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: StrategySettings,
): StrategyResult {
  const ashare = settings.ashare
  const rules: MatchRules = {
    tickSize: dec(settings.tickSize),
    // A 股：量不够时的部分成交也按申报单位的步长取整（主板 100 股）。
    qtyStep: ashare ? dec(String(ashare.lot.step)) : dec(settings.qtyStep),
    slippageTicks: settings.slippageTicks,
    limitTouchFills: false,
  }
  const step = dec(settings.qtyStep)
  const rate = settings.commissionPercent / 100
  const costs = { commission: 0, stamp: 0, transfer: 0 }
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

  let cash = settings.initialCapital
  /** 带符号的持仓数量（多正空负）。 */
  let position = ZERO
  const open = new Map<number, Open>()
  let activeTrade: number | null = null
  let pending: Pending[] = []
  let seq = 0

  const barEnd = (index: number): number => {
    const next = bars[index + 1]
    if (next) return next.time
    const previous = bars[index - 1]
    return at(bars, index).time + (previous ? at(bars, index).time - previous.time : 60_000)
  }

  /** S3：已成交的仓位加上还没成交完的委托。 */
  const expected = (): { qty: Dec; signal: number | null } => {
    let qty = position
    let signal = activeTrade === null ? null : at(trades, activeTrade).signal
    for (const item of pending) {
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
  ) =>
    pending.push({
      order: {
        id: String(++seq),
        side,
        type: 'market',
        qty,
        filled: ZERO,
        limit: null,
        stop: null,
        triggered: false,
        activeFrom,
        seq,
      },
      role,
      trade,
      signal,
    })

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
        // S3：撤掉没成交完的进场委托，只平已成交的；一点都没成交的那笔就没有了（最后按 entryBar 筛掉）。
        for (const item of pending) if (item.role === 'entry') item.order.qty = item.order.filled
        pending = pending.filter((item) => item.order.filled.lt(item.order.qty))
        now = expected()
        if (now.qty.isZero()) return
        if (activeTrade === null) return
        at(trades, activeTrade).exitSignal = exitSignal
        submit(now.qty.gt(0) ? 'sell' : 'buy', now.qty.abs(), next.time, 'exit', activeTrade, exitSignal)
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
        })
        submit(intent.direction === 1 ? 'buy' : 'sell', qty, next.time, 'entry', id, intent.signal)
      } else if (holding && (intent.kind === 'closeAll' || now.signal === intent.signal)) {
        flatten(intent.kind === 'close' ? intent.signal : null)
      }
    }
  }

  const equityAt = (price: number) => cash + position.toNumber() * price

  const apply = (item: Pending, qty: Dec, price: number, bar: number, time: number) => {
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
      if (buy) bought.set(at(ashare.days, bar), (bought.get(at(ashare.days, bar)) ?? 0) + amount)
    } else {
      commission = value * rate
      costs.commission += commission
    }
    cash += buy ? -amount * price - commission : amount * price - commission
    position = buy ? position.plus(qty) : position.minus(qty)
    fills.push({ bar, time, side: item.order.side, qty: amount, price, commission, trade: item.trade, role: item.role })
    let holding = open.get(item.trade)
    if (item.role === 'entry') {
      const trade = at(trades, item.trade)
      if (!holding) {
        holding = { trade, entered: ZERO, exited: ZERO, entryCost: 0, exitValue: 0 }
        open.set(item.trade, holding)
        activeTrade = item.trade
        trade.entryBar = bar
        trade.entryTime = time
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
      if (holding.exited.gte(holding.entered)) {
        trade.exitBar = bar
        trade.exitTime = time
        trade.open = false
        const sign = trade.side === 'long' ? 1 : -1
        trade.pnl = sign * (holding.exitValue - holding.entryCost) - trade.commission
        open.delete(item.trade)
        if (activeTrade === item.trade) activeTrade = null
      }
    }
  }

  bars.forEach((raw, index) => {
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
    if (pending.length > 0) {
      const orders = pending.map((item) => item.order)
      // S10、S11：出场卖单这一根能卖多少。
      const downOpen = ashare && limit !== null && raw.open <= limit.down
      const day = ashare?.days[index] ?? 0
      let sellable = ashare?.settlement === 'T+1' ? position.minus(num(bought.get(day) ?? 0)) : null
      let flagged = false
      const room = (order: EngineOrder): Dec => {
        const left = order.qty.minus(order.filled)
        if (!ashare || order.side !== 'sell' || position.lte(0)) return left
        if (downOpen) {
          if (!flagged) blocks.push({ bar: index, reason: 'limit-down' })
          flagged = true
          return ZERO
        }
        if (sellable !== null && sellable.lt(left)) {
          if (!flagged) blocks.push({ bar: index, reason: 't1' })
          flagged = true
          return sellable.gt(0) ? sellable : ZERO
        }
        return left
      }
      const matched = matchBar(
        orders,
        bar,
        rules,
        room,
        undefined,
        sellable === null
          ? undefined
          : (order, qty) => {
              if (sellable !== null && order.side === 'sell') sellable = sellable.minus(qty)
            },
      )
      for (const fill of matched) {
        const item = pending.find((entry) => entry.order.id === fill.orderId)!
        apply(item, fill.qty, fill.price.toNumber(), index, fill.time)
      }
      pending = pending.filter((item) => item.order.filled.lt(item.order.qty))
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
    equity.push(equityAt(raw.close))
    decide(index)
  })

  if (pending.length > 0 && bars.length > 0) skipped.push({ bar: bars.length - 1, reason: 'unfilled' })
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
        trade.commission
    }
  }
  const filled = trades.filter((trade) => trade.entryBar >= 0)
  const renumber = new Map(filled.map((trade, at) => [trade.id, at]))
  for (const fill of fills) fill.trade = renumber.get(fill.trade) ?? fill.trade
  filled.forEach((trade, at) => (trade.id = at))
  return { trades: filled, fills, equity, skipped, blocks, costs }
}

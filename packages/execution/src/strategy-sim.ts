// SPDX-License-Identifier: AGPL-3.0-only
import { dec, D, ZERO, type Dec, type Side } from '@katanaview/ledger'
import { matchBar, type BarPrint, type EngineOrder, type MatchRules } from './matching.ts'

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

/** 一根 K 线：time 开盘时刻（毫秒）。数是 JS 数（脚本里也是 f64）。 */
export type StrategyBar = { time: number; open: number; high: number; low: number; close: number; volume: number }

/** 脚本的一条意图（形状同 @katanaview/script 的 StrategyIntent；执行包不依赖脚本包，这里按形状写一份）。 */
export type StrategyIntentInput =
  | { bar: number; kind: 'entry'; signal: number; direction: 1 | -1; qty: number | null }
  | { bar: number; kind: 'close'; signal: number }
  | { bar: number; kind: 'closeAll' }

export type StrategyQtyType = 'fixed' | 'percent_of_equity' | 'cash'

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
  skipped: { bar: number; reason: 'zero-qty' | 'last-bar' | 'unfilled' }[]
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

export function simulateStrategy(
  bars: readonly StrategyBar[],
  intents: readonly StrategyIntentInput[],
  settings: StrategySettings,
): StrategyResult {
  const rules: MatchRules = {
    tickSize: dec(settings.tickSize),
    qtyStep: dec(settings.qtyStep),
    slippageTicks: settings.slippageTicks,
    limitTouchFills: false,
  }
  const step = dec(settings.qtyStep)
  const rate = settings.commissionPercent / 100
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
  let open: Open | null = null
  let pending: Pending[] = []
  let seq = 0

  const barEnd = (index: number): number => {
    const next = bars[index + 1]
    if (next) return next.time
    const previous = bars[index - 1]
    return bars[index].time + (previous ? bars[index].time - previous.time : 60_000)
  }

  /** S3：已成交的仓位加上还没成交完的委托。 */
  const expected = (): { qty: Dec; signal: number | null } => {
    let qty = position
    let signal = open?.trade.signal ?? null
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
    const close = bars[index].close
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
        const trade = pendingTrade()
        if (trade !== null) trades[trade].exitSignal = exitSignal
        submit(now.qty.gt(0) ? 'sell' : 'buy', now.qty.abs(), next.time, 'exit', trade ?? -1, exitSignal)
      }
      if (intent.kind === 'entry') {
        if (direction === intent.direction) continue
        const want =
          intent.qty ??
          (settings.qtyType === 'fixed'
            ? settings.qtyValue
            : settings.qtyType === 'cash'
              ? settings.qtyValue / close
              : (equityAt(close) * settings.qtyValue) / 100 / close)
        const qty = floorTo(want, step)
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

  /** 现在（含还没成交完的委托）持着的是第几笔交易。 */
  const pendingTrade = (): number | null => {
    for (let at = pending.length - 1; at >= 0; at--) if (pending[at].role === 'entry') return pending[at].trade
    return open?.trade.id ?? null
  }

  const equityAt = (price: number) => cash + position.toNumber() * price

  const apply = (item: Pending, qty: Dec, price: number, bar: number, time: number) => {
    const amount = qty.toNumber()
    const commission = amount * price * rate
    const buy = item.order.side === 'buy'
    cash += buy ? -amount * price - commission : amount * price - commission
    position = buy ? position.plus(qty) : position.minus(qty)
    fills.push({ bar, time, side: item.order.side, qty: amount, price, commission, trade: item.trade, role: item.role })
    if (item.role === 'entry') {
      const trade = trades[item.trade]
      if (!open || open.trade !== trade) {
        open = { trade, entered: ZERO, exited: ZERO, entryCost: 0, exitValue: 0 }
        trade.entryBar = bar
        trade.entryTime = time
      }
      open.entered = open.entered.plus(qty)
      open.entryCost += amount * price
      trade.quantity = open.entered.toNumber()
      trade.entryPrice = open.entryCost / trade.quantity
      trade.commission += commission
    } else if (open) {
      const trade = open.trade
      open.exited = open.exited.plus(qty)
      open.exitValue += amount * price
      trade.commission += commission
      trade.exitPrice = open.exitValue / open.exited.toNumber()
      if (open.exited.gte(open.entered)) {
        trade.exitBar = bar
        trade.exitTime = time
        trade.open = false
        const sign = trade.side === 'long' ? 1 : -1
        trade.pnl = sign * (open.exitValue - open.entryCost) - trade.commission
        open = null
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
    if (pending.length > 0) {
      const orders = pending.map((item) => item.order)
      const matched = matchBar(orders, bar, rules)
      for (const fill of matched) {
        const item = pending.find((entry) => entry.order.id === fill.orderId)!
        apply(item, fill.qty, fill.price.toNumber(), index, fill.time)
      }
      pending = pending.filter((item) => item.order.filled.lt(item.order.qty))
    }
    // S6：持仓期间每根的浮盈浮亏极值。
    const holding = open as Open | null
    if (holding && holding.entered.gt(0)) {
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
  // S7：没平的那笔按最后一根收盘价计；一笔都没成交的进场（量一直不够，或最后一根）不算交易。
  const last = bars.at(-1)
  const final = open as Open | null
  if (final && last) {
    const { trade } = final
    const qty = final.entered.minus(final.exited).toNumber()
    const sign = trade.side === 'long' ? 1 : -1
    trade.pnl =
      sign * (last.close - trade.entryPrice) * qty +
      sign * (final.exitValue - trade.entryPrice * final.exited.toNumber()) -
      trade.commission
  }
  const filled = trades.filter((trade) => trade.entryBar >= 0)
  const renumber = new Map(filled.map((trade, at) => [trade.id, at]))
  for (const fill of fills) fill.trade = renumber.get(fill.trade) ?? fill.trade
  filled.forEach((trade, at) => (trade.id = at))
  return { trades: filled, fills, equity, skipped }
}

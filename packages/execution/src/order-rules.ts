// SPDX-License-Identifier: AGPL-3.0-only
import {
  allowsExactClose,
  canon,
  dec,
  balanceExcludes,
  sellBalance,
  sellReservation,
  isMultiple,
  validQuantity,
  ZERO,
  type Account,
  type Dec,
  type TriggerPxType,
  type InstrumentSpec,
  type Order,
} from '@katanaview/ledger'
import { checkAshareOrder } from './ashare-rules.ts'
import { isAuctionTif } from './paper-orders.ts'
import {
  reject,
  TIFS,
  type GatewayResult,
  type Venue,
  type VenueOrderIn,
  type VenueRestoreIn,
  type Tif,
} from './types.ts'

declare const checked: unique symbol
export type Checked<T, Op extends 'submit' | 'amend' | 'bracket' | 'restore'> = T & { readonly [checked]: Op }
export type OrderFields = Pick<VenueOrderIn, 'instrument' | 'side' | 'type' | 'qty' | 'price' | 'stopPrice'>
export type Amendment = Partial<Pick<VenueOrderIn, 'qty' | 'triggerPxType'>> & {
  /** 同一张算法单的止盈腿，随止损一起确认。 */
  pairedProfit?: { id: string; price: string; triggerPxType: TriggerPxType }
  automatic?: boolean
  exit?: NonNullable<Order['exit']>
  price?: string
  stopPrice?: string
}
export type BracketChange = {
  [K in keyof NonNullable<VenueOrderIn['bracket']>]?:
    | (NonNullable<VenueOrderIn['bracket']>[K] & { fresh?: boolean; exit?: NonNullable<Order['exit']> })
    | null
}
type Failure = Extract<GatewayResult, { ok: false }>
type Context = { account: Account; target: Pick<Venue, 'validate' | 'ashare'>; spec: InstrumentSpec }
type Existing = OrderFields & Pick<Order, 'id' | 'filledQty' | 'tif' | 'reduceOnly'>
type Options = { tif: Tif; exempt?: ReadonlySet<string> | undefined; withBracket?: boolean; reduceOnly?: boolean }
type Submission = 'place' | 'protection' | 'level' | 'released' | 'reverse' | { confirmedSale: Dec }
type Inventory = {
  specOf: (instrument: string) => InstrumentSpec | undefined
  reduceRoom: (order: { accountId: string; instrument: string; side: Order['side'] }) => Dec | null
  ordersOf: (accountId: string) => Order[]
  netQty: (accountId: string, instrument: string) => string
  quoteHold?: ((account: string, instrument: string) => Dec) | undefined
  isLiveOrder: (order: Order) => boolean
  /** 改单发出去还没确认时要改成的数量。 */
  amendedQty: (id: string) => string | undefined
}

function changed(price: string | null, original: string | null) {
  return price !== original && (price === null || original === null || !dec(price).eq(original))
}

// 只给实际检查过的字段加标记。台账分配的委托号和关联信息在送单时补齐。
function pass<T, Op extends 'submit' | 'amend' | 'bracket' | 'restore'>(value: T, _operation: Op) {
  return { ok: true as const, value: value as Checked<T, Op> }
}

export type OrderRules = ReturnType<typeof createOrderRules>

export function createOrderRules({
  ordersOf,
  netQty,
  quoteHold,
  isLiveOrder,
  reduceRoom,
  specOf,
  amendedQty,
}: Inventory) {
  // 改单没确认前不知道场所按新的还是旧的算，占用取大的那个
  const reserving = (orders: Order[]) =>
    orders.map((order) => {
      const next = amendedQty(order.id)
      return next !== undefined && dec(next).gt(order.qty) ? { ...order, qty: next } : order
    })

  function spotReserved(
    accountId: string,
    base: string,
    booked: Order[],
    limitsFrozen: boolean,
    exempt?: ReadonlySet<string>,
  ) {
    return sellReservation(
      reserving(booked),
      accountId,
      (ref) => {
        const spec = specOf(ref)
        return spec?.kind === 'spot' && spec.base === base
      },
      (item) => isLiveOrder(item) && !exempt?.has(item.id),
      limitsFrozen,
    )
  }

  function check(
    { target, account, spec }: Context,
    order: OrderFields,
    { tif, exempt, withBracket, reduceOnly }: Options,
    when: Submission | 'amend',
    old?: Existing,
  ): Failure | null {
    const protection = when === 'protection' || when === 'level'
    const { instrument, side, type, qty, price, stopPrice } = order
    const total = dec(qty)
    const quantityChanged = !old || !total.eq(old.qty)
    // 涨跌停只约束实际申报的限价。加量等同重新申报，单改触发条件不重报限价。
    const checkLimit = price !== null && (!old || changed(price, old.price) || total.gt(old.qty))
    const stopChanged = stopPrice !== null && (!old || changed(stopPrice, old.stopPrice))
    const remaining = old ? total.minus(old.filledQty) : total
    const checkSale = !protection && side === 'sell' && (!old || total.gt(old.qty))
    if (quantityChanged && account.paper?.market !== 'ashare' && when !== 'protection') {
      const step = dec(spec.qtyStep)
      const min = dec(spec.minQty ?? spec.qtyStep)
      const canClose = allowsExactClose(account, side, !!reduceOnly, spec.allowShort)
      const balance = canClose ? (reduceRoom({ accountId: account.id, instrument, side }) ?? undefined) : undefined
      if (!validQuantity(total, step, min, balance?.plus(old?.filledQty ?? 0)))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.qtyStep',
            message: 'qty {qty} 不符合最小量 {min} 和数量步长 {qtyStep}',
            values: { qty, min: canon(min), qtyStep: spec.qtyStep },
          },
        )
    }
    if (!protection) {
      // 现货平仓在撤单前已经问过场所，反手续单在开仓前已按实际成交量复核锁、风控和保证金。
      const own =
        typeof when === 'object' || when === 'released' || when === 'reverse'
          ? undefined
          : target.validate?.(
              { instrument, side, type, qty, price, tif },
              account,
              old ? { quantityChanged } : undefined,
            )
      if (own && !own.ok) return own
      if (isAuctionTif(tif) && withBracket)
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.paper.auctionNoBrackets',
            message: '次日开盘单、今日收盘单不带止盈止损：成交以后在持仓上加',
          },
        )
    } else {
      if (quantityChanged && !total.gt(0))
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.badQtyStep', message: 'qty 要是大于 0、符合数量步长的十进制字符串' },
        )
      for (const field of ['price', 'stopPrice'] as const) {
        const value = order[field]
        if (value !== null && value !== old?.[field] && !isMultiple(dec(value), dec(spec.tickSize)))
          return reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.invalid.badTick',
              message: '{field} {price} 不是最小价位 {tickSize} 的整数倍',
              values: { field, price: value, tickSize: spec.tickSize },
            },
          )
      }
    }
    const situation = target.ashare?.(account, instrument, tif, exempt, checkLimit)
    if (situation && !situation.ok) return situation
    if (situation?.context) {
      const verdict = checkAshareOrder(order, situation.context, {
        protection,
        quantityChanged: quantityChanged && when !== 'protection',
        limitPrice: checkLimit ? price : null,
        triggerPrice: stopChanged ? stopPrice : null,
        remaining,
        checkSale,
      })
      if (!verdict.ok)
        return reject(
          verdict.rule === 'ashare.t1' ? 'position' : verdict.rule === 'ashare.session' ? 'venue' : 'invalid',
          verdict.message,
          verdict.rule,
        )
    }
    if (!checkSale || spec.allowShort) return null
    // 交易所现货的可用余额已经扣了限价挂单。改单先还原本单冻结的余量，条件单仍从台账扣。
    const reported = account.external && spec.kind === 'spot' && account.venue?.balances
    const confirmed = typeof when === 'object' ? when.confirmedSale : null
    const coin = reported ? reported.items.find((i) => i.ccy === spec.base) : undefined
    let held = reported ? dec(coin?.available ?? '0') : (confirmed ?? dec(netQty(account.id, instrument)))
    const booked = ordersOf(account.id)
    const amended = reported && old ? booked.find((item) => item.id === old.id) : undefined
    if (old && amended && balanceExcludes(amended, booked)) held = held.plus(old.qty).minus(old.filledQty)
    // 可用余额可能还没反映刚发出的限价单，同时按币种总量核对所有挂卖。
    const spot = reported ? spotReserved(account.id, spec.base, booked, !confirmed, exempt) : null
    const resting = confirmed
      ? ZERO
      : (spot?.qty ??
        sellReservation(reserving(booked), account.id, instrument, (item) => isLiveOrder(item) && !exempt?.has(item.id))
          .qty)
    const reserved = account.paper && quoteHold ? resting.plus(quoteHold(account.id, instrument)) : resting
    if (remaining.gt(sellBalance(held, reserved))) return rejectSale(instrument, held, reserved)
    if (coin && spot) {
      const total = dec(coin.cash ?? coin.equity)
      if (remaining.gt(total.minus(spot.total))) return rejectSale(instrument, total, spot.total)
    }
    if (confirmed && remaining.gt(confirmed)) return rejectSale(instrument, confirmed, ZERO)
    return null
  }

  function rejectSale(instrument: string, held: Dec, resting: Dec) {
    return reject(
      'position',
      /*i18n*/ {
        id: 'execution.position.noShort',
        message: '{instrument} 不能做空：仓位 {held}，已挂卖单 {resting}',
        values: { instrument, held: canon(held), resting: canon(resting) },
      },
    )
  }

  function submit(when: Submission, context: Context, order: OrderFields, options: Options = { tif: 'GTC' }) {
    return check(context, order, options, when) ?? pass(order, 'submit')
  }
  function amend(
    when: 'amend' | 'protection' | 'level',
    context: Context,
    old: Existing,
    patch: Amendment,
    exempt?: Set<string>,
  ) {
    const tif = TIFS.find((value) => value === old.tif) ?? 'GTC'
    const options = { tif, reduceOnly: old.reduceOnly === true, exempt: (exempt ?? new Set<string>()).add(old.id) }
    return check(context, { ...old, ...patch }, options, when, old) ?? pass(patch, 'amend')
  }
  function bracket(
    when: 'protection',
    context: Context,
    entry: Order,
    legs: {
      takeProfit?: { price: string } | null
      stopLoss?: { stopPrice: string } | null
    },
  ) {
    for (const leg of [legs.takeProfit, legs.stopLoss]) {
      if (!leg) continue
      const result = submit(when, context, {
        instrument: entry.instrument,
        side: entry.side === 'buy' ? 'sell' : 'buy',
        qty: entry.qty,
        type: 'price' in leg ? 'limit' : 'stop',
        price: 'price' in leg ? leg.price : null,
        stopPrice: 'stopPrice' in leg ? leg.stopPrice : null,
      })
      if (!result.ok) return result
    }
    // 新腿的编号由台账分配，预检通过后才能写账取号。
    return {
      ok: true as const,
      bind: (
        identity: (key: 'takeProfit' | 'stopLoss') => {
          id: string
          triggerPxType?: TriggerPxType
        },
      ) => {
        const change: BracketChange = {}
        if (legs.takeProfit !== undefined)
          change.takeProfit = legs.takeProfit && { ...legs.takeProfit, ...identity('takeProfit') }
        if (legs.stopLoss !== undefined)
          change.stopLoss = legs.stopLoss && { ...legs.stopLoss, ...identity('stopLoss') }
        return pass(change, 'bracket').value
      },
    }
  }
  // 接回台账里的原单，不重新申报，也不能拿恢复凭据发新单。
  function restore(when: 'restore', entries: VenueRestoreIn[]) {
    return pass(entries, when).value
  }
  // 撤单前只能先问场所。等余额解冻后，实际卖出的数量还要走 submit。
  function beforeRelease(target: Venue, account: Account, order: Omit<OrderFields, 'stopPrice'>) {
    return target.validate?.({ ...order, tif: 'GTC' }, account)
  }
  return { submit, amend, bracket, restore, beforeRelease, spotReserved }
}

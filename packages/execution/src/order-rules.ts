// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  guardedQty,
  isMultiple,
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
export type Amendment = Partial<Pick<VenueOrderIn, 'qty' | 'triggerPxType'>> & { price?: string; stopPrice?: string }
export type BracketChange = {
  [K in keyof NonNullable<VenueOrderIn['bracket']>]?: NonNullable<VenueOrderIn['bracket']>[K] | null
}
type Failure = Extract<GatewayResult, { ok: false }>
type Context = { account: Account; target: Pick<Venue, 'validate' | 'ashare'>; spec: InstrumentSpec }
type Existing = OrderFields & Pick<Order, 'id' | 'filledQty' | 'tif'>
type Options = { tif: Tif; exempt?: ReadonlySet<string> | undefined; withBracket?: boolean }
type Submission = 'place' | 'protection' | 'level' | 'released' | 'reverse' | { confirmedSale: Dec }
type Inventory = {
  ordersOf: (accountId: string) => Order[]
  netQty: (accountId: string, instrument: string) => string
  isLiveOrder: (order: Order) => boolean
}

function changed(price: string | null, original: string | null) {
  return price !== original && (price === null || original === null || !dec(price).eq(original))
}

// 只给实际检查过的字段加标记。台账分配的委托号和关联信息在送单时补齐。
function pass<T, Op extends 'submit' | 'amend' | 'bracket' | 'restore'>(value: T, _operation: Op) {
  return { ok: true as const, value: value as Checked<T, Op> }
}

export type OrderRules = ReturnType<typeof createOrderRules>

export function createOrderRules({ ordersOf, netQty, isLiveOrder }: Inventory) {
  function check(
    { target, account, spec }: Context,
    order: OrderFields,
    { tif, exempt, withBracket }: Options,
    when: Submission | 'amend',
    old?: Existing,
  ): Failure | null {
    const protection = when === 'protection' || when === 'level'
    const { instrument, side, type, qty, price, stopPrice } = order
    const total = dec(qty)
    const quantityChanged = !old || !total.eq(old.qty)
    const checkLimit = !old || changed(price, old.price) || (price !== null && total.gt(old.qty))
    // 普通新单沿用原口径，只按限价判涨跌停。保护腿的触发价也要对齐价位。
    const stopChanged = old ? changed(stopPrice, old.stopPrice) : protection
    const remaining = old ? total.minus(old.filledQty) : total
    // 现货只在增量时重查余额，原单冻结的余额可能还没同步。A 股改价还要核对当天可卖。
    const checkSale =
      !protection && side === 'sell' && (!old || total.gt(old.qty) || (spec.kind === 'stock' && !quantityChanged))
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
      if (
        quantityChanged &&
        (!total.gt(0) || ((when !== 'protection' || spec.kind !== 'stock') && !isMultiple(total, dec(spec.qtyStep))))
      )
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
    const situation = target.ashare?.(
      account,
      instrument,
      tif,
      exempt,
      !protection && (checkLimit || (stopChanged && stopPrice !== null)),
    )
    if (situation && !situation.ok) return situation
    if (situation?.context) {
      const verdict = checkAshareOrder(order, situation.context, {
        protection,
        quantityChanged: quantityChanged && when !== 'protection',
        priceChanged: checkLimit,
        stopChanged,
        sale: checkSale ? remaining : null,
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
    let held = reported
      ? dec(reported.items.find((i) => i.ccy === spec.base)?.available ?? '0')
      : (confirmed ?? dec(netQty(account.id, instrument)))
    if (confirmed && confirmed.lt(held)) held = confirmed
    if (reported && old?.type === 'limit') held = held.plus(old.qty).minus(old.filledQty)
    // 服务已按交易所挂单和冻结量算过可卖，不重复扣。普通委托和台账平仓按附件实际生效量扣。
    let resting = ZERO
    if (!confirmed) {
      const orders = ordersOf(account.id)
      for (const item of orders) {
        if (!isLiveOrder(item) || item.side !== 'sell' || item.instrument !== instrument || exempt?.has(item.id))
          continue
        if (reported && item.type !== 'stop' && item.type !== 'stop_limit') continue
        const parent = item.parentId ? orders.find((order) => order.id === item.parentId) : undefined
        resting = resting.plus(guardedQty(item, parent))
      }
    }
    if (remaining.gt(held.minus(resting)))
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.position.noShort',
          message: '{instrument} 不能做空：仓位 {held}，已挂卖单 {resting}',
          values: { instrument, held: canon(held), resting: canon(resting) },
        },
      )
    return null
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
    const options = { tif, exempt: (exempt ?? new Set<string>()).add(old.id) }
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
  return { submit, amend, bracket, restore, beforeRelease }
}

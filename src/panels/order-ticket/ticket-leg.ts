// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pure side-leg calculation and risk/reward summary helpers for OrderTicketForm.
 *
 * Isolates order-request assembly, fee estimation, reduce-only validation,
 * tick-offset conversion, and R-multiple plan lines from React rendering so
 * calculations remain pure and directly unit-testable.
 */
import { t } from '@lingui/core/macro'
import {
  allowsExactClose,
  dec,
  formatPrice,
  formatQty,
  paperFeeTotal,
  paperRatesFor,
  parseDec,
  type Account,
  type Dec,
  type OrderType,
  type Side,
  type SliceMethod,
  type TriggerPxType,
} from '@katanaview/ledger'
import type { OrderRequest, Tif } from '../../execution/client'
import { textOf } from '../../i18n/text'
import { resolveRule, type AutoRule } from '../ledger-tables/auto-rule'
import { entryOf, feeOf, planOf, ticketRequest, type TicketDraft } from '../kit/order/order-ticket-model'
import {
  exitPriceAt,
  exitPriceAtPercent,
  priceAtTicks,
  REF_NAMES,
  signedTicks,
  ticksFrom,
  type TopOfBook,
} from '../kit/order/order-ticket-offset'
import { orderContracts, type QtyBasis, type QtyUnit } from '../kit/order/order-ticket-qty'
import { detectImmediateExecution, type ImmediateExecutionWarning } from './immediate-exec'
import { slicePrice } from './slice-method'
import { bboPrice, closable, reduceBlock, type BboMode } from './ticket-actions'
import type { TicketPrices } from './use-ticket-form-state'

/** Input parameters needed to evaluate one side (buy or sell) of the ticket. */
export interface TicketLegContext {
  readonly method?: SliceMethod | null
  readonly account: Account
  readonly instrument: string
  readonly type: OrderType
  readonly tif: Tif
  readonly last: string | null
  readonly tick: string
  readonly book: TopOfBook | null
  readonly bbo: BboMode | null
  readonly prices: TicketPrices
  readonly byTicks: Readonly<Partial<Record<keyof TicketPrices, boolean>>>
  readonly triggers: Readonly<Record<'takeProfit' | 'stopLoss', TriggerPxType>>
  readonly triggerTypes: readonly TriggerPxType[]
  readonly exitsOk: boolean
  readonly exitsOn: boolean
  readonly autoStop?: AutoRule | undefined
  readonly closing: boolean
  readonly reducing: boolean
  readonly margin: boolean
  readonly contractSize: string
  readonly faceValue: string | null
  readonly contractIsRequestUnit: boolean
  readonly qtyStep: string
  readonly minQty?: string
  readonly qtyPlaces: number | null
  readonly leverage: number | null
  readonly held: Dec | null
  readonly otherBookCount: number
  readonly typed: string
  readonly closeTyped: string
  /** 单位换了、还没重新填：没有数量，不许当「全部平掉」或拿默认数量顶上。 */
  readonly refill: boolean
  readonly fallbackQty: string
  readonly unit: QtyUnit
  readonly closeUnit: QtyUnit
  readonly byPercent?: boolean
  readonly ocoGroupId?: string | null
  readonly closeOnTrigger?: boolean
}

/** Computed per-side order preview, request payload, fee, and validation block. */
export interface TicketLeg {
  readonly side: Side
  readonly price: string
  readonly entry: Dec | null
  readonly qty: string
  readonly takeProfit: string
  readonly stopLoss: string
  readonly request: OrderRequest | string
  readonly quantity: Dec | null
  readonly notional: Dec | null
  readonly fee: Dec | null
  readonly plan: ReturnType<typeof planOf>
  readonly basis: QtyBasis
  readonly canClose: Dec
  readonly blockedBy: string | null
  readonly coins: Dec | null
  readonly immediateWarning: ImmediateExecutionWarning | null
}

export function stopConfirmation(leg: TicketLeg, priceText: (price: string) => string) {
  const { request } = leg
  if (typeof request === 'string' || !request.stopLoss) return ''
  const trailing = request.autoStop?.trailing
  const fixed = t`止损 ${priceText(request.stopLoss)}`
  if (!trailing) return fixed
  const moving = trailing.unit === 'percent' ? t`移动止损 ${trailing.distance}%` : t`移动止损 ${trailing.distance} 跳`
  return `${fixed} · ${moving}`
}

/** Resolves entry/stop price from either direct price input or tick offset from `last`. */
export function resolvePriceFromLast(
  key: 'price' | 'stopPrice',
  prices: TicketPrices,
  byTicks: Readonly<Partial<Record<keyof TicketPrices, boolean>>>,
  last: string | null,
  tick: string,
): string {
  return byTicks[key] ? (last ? (priceAtTicks(last, prices[key], tick) ?? '') : '') : prices[key]
}

/** Computes a complete side leg (`buy` or `sell`) from the current ticket context. */
export function computeTicketLeg(ctx: TicketLegContext, side: Side): TicketLeg {
  const neutralPrice = resolvePriceFromLast('price', ctx.prices, ctx.byTicks, ctx.last, ctx.tick)
  const stopPrice = resolvePriceFromLast('stopPrice', ctx.prices, ctx.byTicks, ctx.last, ctx.tick)
  const price = ctx.method
    ? slicePrice(ctx.method, side, ctx.book, ctx.last)
    : ctx.bbo && ctx.type === 'limit'
      ? (bboPrice(ctx.bbo, side, ctx.book) ?? '')
      : neutralPrice
  const entry = entryOf(ctx.type, { price, stopPrice }, ctx.last)
  const triggerOf = (key: 'takeProfit' | 'stopLoss'): TriggerPxType =>
    ctx.triggerTypes.includes(ctx.triggers[key]) ? ctx.triggers[key] : 'last'
  const exitPrice = (key: 'takeProfit' | 'stopLoss') =>
    ctx.byPercent
      ? entry
        ? (exitPriceAtPercent(side, key, entry.toFixed(), ctx.prices[key], ctx.tick) ?? '')
        : ''
      : ctx.byTicks[key]
        ? entry
          ? (exitPriceAt(side, key, entry.toFixed(), ctx.prices[key], ctx.tick) ?? '')
          : ''
        : ctx.prices[key]

  const withExits = !ctx.reducing && ctx.exitsOk && ctx.exitsOn
  const takeProfit = withExits ? exitPrice('takeProfit') : ''
  const stopLoss = withExits ? exitPrice('stopLoss') : ''
  const canClose = closable(side, ctx.held)
  const basis: QtyBasis = {
    minQty: ctx.minQty,
    sellHolding: allowsExactClose(ctx.account, side, ctx.reducing, ctx.margin) ? canClose : undefined,
    contractSize: ctx.contractSize,
    faceValue: ctx.faceValue,
    margin: ctx.margin,
    price: entry?.toFixed() ?? ctx.last,
    leverage: ctx.leverage,
    // 移动止损从这个固定价起步，只会往有利方向走，风险按它算
    stopLoss: stopLoss.trim() || null,
  }
  let qty: string
  if (ctx.refill) qty = ''
  else if (ctx.closing) {
    const placed =
      ctx.closeTyped.trim() === '' ? canClose : orderContracts(ctx.closeTyped, ctx.closeUnit, basis, ctx.qtyStep)
    qty = placed && placed.gt(0) ? placed.toFixed() : ''
  } else {
    const placed = ctx.typed.trim() === '' ? null : orderContracts(ctx.typed, ctx.unit, basis, ctx.qtyStep)
    qty =
      ctx.typed.trim() === ''
        ? ctx.fallbackQty
        : ctx.unit === 'contract' && ctx.contractIsRequestUnit
          ? ctx.typed
          : (placed?.toFixed() ?? '')
  }

  // 金额要按这一边的数量换成跳数
  const rule =
    withExits && ctx.autoStop
      ? resolveRule(ctx.autoStop, parseDec(qty)?.times(ctx.contractSize).toFixed() ?? '', ctx.tick)
      : undefined
  const draft: TicketDraft = {
    side,
    type: ctx.type,
    qty,
    ...(rule ? { autoStop: rule } : {}),
    tif: ctx.tif,
    price,
    stopPrice,
    takeProfit,
    stopLoss,
    takeProfitTrigger: triggerOf('takeProfit'),
    stopLossTrigger: triggerOf('stopLoss'),
    ocoGroupId: ctx.ocoGroupId ?? null,
    closeOnTrigger: ctx.closeOnTrigger === true,
  }
  const made =
    rule === null || (rule && stopLoss.trim() === '')
      ? t`请检查止损价，和自动保本、移动止损填的数`
      : ticketRequest(ctx.account.id, ctx.instrument, draft)
  const request =
    typeof made === 'string'
      ? made
      : {
          ...made,
          ...(ctx.reducing ? { reduceOnly: true } : {}),
          ...(ctx.method ? { slice: ctx.method, tif: 'GTC' as const } : {}),
        }
  const quantity = parseDec(qty.trim())
  const notional = entry && quantity ? entry.times(quantity).times(dec(ctx.contractSize)) : null
  const rests =
    ctx.type === 'limit' &&
    entry !== null &&
    ctx.last !== null &&
    (side === 'buy' ? entry.lt(ctx.last) : entry.gt(ctx.last))

  const replay = ctx.account.replay
  const fee =
    notional && quantity && replay
      ? feeOf(notional, quantity, replay.commissionRate, replay.commissionPerUnit)
      : notional && ctx.account.paper
        ? paperFeeTotal(
            paperRatesFor(ctx.account.paper, ctx.margin ? 'linear' : 'spot', rests ? 'maker' : 'taker'),
            side,
            notional,
          )
        : null

  const plan = planOf({
    side,
    entry,
    qty,
    contractSize: ctx.contractSize,
    takeProfit: takeProfit.trim() === '' ? null : takeProfit,
    // 移动止损从这个固定价起步，只会往有利方向走，风险按它算
    stopLoss: stopLoss.trim() || null,
  })
  const missingExit = withExits && !ctx.prices.takeProfit.trim() && !ctx.prices.stopLoss.trim()
  const invalidExit =
    withExits &&
    ((ctx.prices.takeProfit.trim() && !parseDec(takeProfit.trim())?.gt(0)) ||
      (ctx.prices.stopLoss.trim() && !parseDec(stopLoss.trim())?.gt(0)))
  const wrong = missingExit
    ? t`填写止盈或止损价`
    : invalidExit
      ? t`检查止盈止损价格或跳数`
      : plan.reward?.lte(0) === true
        ? side === 'buy'
          ? t`止盈会立刻触发，须高于入场价`
          : t`止盈会立刻触发，须低于入场价`
        : plan.risk?.lte(0) === true
          ? side === 'buy'
            ? t`止损会立刻触发，须低于入场价`
            : t`止损会立刻触发，须高于入场价`
          : null

  const short = ctx.reducing ? reduceBlock(canClose, quantity) : null
  const blockedBy = ctx.reducing
    ? ctx.otherBookCount > 0
      ? t`有全仓、逐仓几份仓位，到仓位表里选一份平`
      : short === 'none'
        ? ctx.closing
          ? side === 'sell'
            ? t`没有多仓可平`
            : t`没有空仓可平`
          : side === 'sell'
            ? t`没有多仓可减`
            : t`没有空仓可减`
        : short === 'over'
          ? ctx.closing
            ? t`超过可平 ${formatQty(canClose.toFixed(), ctx.qtyPlaces)}`
            : t`超过可减 ${formatQty(canClose.toFixed(), ctx.qtyPlaces)}`
          : null
    : wrong

  const coins = quantity ? quantity.times(dec(ctx.contractSize)) : null
  const immediateWarning = ctx.method
    ? null
    : detectImmediateExecution({
        side,
        type: ctx.type,
        price,
        stopPrice,
        last: ctx.last,
        book: ctx.book,
      })
  return {
    side,
    price,
    entry,
    qty,
    takeProfit,
    stopLoss,
    request,
    quantity,
    notional,
    fee,
    plan,
    basis,
    canClose,
    blockedBy,
    coins,
    immediateWarning,
  }
}

/** Computes the secondary tick/price readout displayed inside a price StepField. */
export function computeFieldReadout(
  key: keyof TicketPrices,
  prices: TicketPrices,
  byTicks: Readonly<Partial<Record<keyof TicketPrices, boolean>>>,
  last: string | null,
  tick: string,
  pricePlaces: number | null,
  entry: Dec | null,
): string | null {
  const text = prices[key].trim()
  if (text === '') return null
  if (key === 'price' || key === 'stopPrice') {
    const value = resolvePriceFromLast(key, prices, byTicks, last, tick)
    if (byTicks[key]) return value === '' ? '—' : formatPrice(value, pricePlaces)
    const ticks = last ? ticksFrom(text, last, tick) : null
    return ticks === null ? null : `${textOf(REF_NAMES.last)} ${signedTicks(ticks)}`
  }
  if (byTicks[key]) return null
  const ticks = entry ? ticksFrom(text, entry.toFixed(), tick) : null
  return ticks === null ? null : t`${Math.abs(ticks)} 跳`
}

/** Converts a field value when toggling between price and tick-offset input. */
export function computeFlippedFieldValue(
  key: keyof TicketPrices,
  prices: TicketPrices,
  byTicks: Readonly<Partial<Record<keyof TicketPrices, boolean>>>,
  last: string | null,
  tick: string,
  entry: Dec | null,
): string {
  const text = prices[key].trim()
  if (text === '') return ''
  if (byTicks[key]) {
    return key === 'price' || key === 'stopPrice' ? resolvePriceFromLast(key, prices, byTicks, last, tick) : ''
  }
  if (key === 'price' || key === 'stopPrice') {
    return last ? String(ticksFrom(text, last, tick) ?? '') : ''
  }
  const ticks = entry ? ticksFrom(text, entry.toFixed(), tick) : null
  return ticks === null ? '' : String(Math.abs(ticks))
}

// SPDX-License-Identifier: AGPL-3.0-only
import { textOf, type Text } from '../../i18n/text'
import { msg, t } from '@lingui/core/macro'
import type { OrderRequest, Tif } from '../../execution/client'
import { D, parseDec, type Dec, type OrderType, type Side } from '@katanaview/ledger'

// 下单面板的纯函数（#253）：表单 → 下单请求。字段和订单类型照 TradingView 的下单面板（Order Ticket，2026-10-11 读自帮助中心
// support/solutions/43000691889：市价、限价、止损、止损限价，数量默认 1，外汇 1000；止盈止损可以跟着入场单一起设）。
// 这里只把空格子变成「没有」、给必填项写人话的提示；价格是不是最小价位的整数倍、止盈止损在不在对的一边，由 Gateway 校验（唯一的校验处）。

export const ORDER_TYPES: readonly (readonly [OrderType, Text])[] = [
  ['market', msg`市价`],
  ['limit', msg`限价`],
  ['stop', msg`止损`],
  ['stop_limit', msg`止损限价`],
]
/**
 * 面板上的三个类型页签（#387 第三版对齐稿，照 TradingView 下单面板实看 2026-10-18：Market / Limit / Stop 三个页签；
 * 币安是 Limit / Market / Conditional）：市价、限价、条件，止损和止损限价收在「条件」里再选。
 */
export type EntryTab = 'market' | 'limit' | 'conditional'
export const ENTRY_TABS: readonly (readonly [EntryTab, Text])[] = [
  ['market', msg`市价`],
  ['limit', msg`限价`],
  ['conditional', msg({ message: '条件', context: 'order' })],
]
export const CONDITIONAL_TYPES: readonly (readonly [OrderType, Text])[] = [
  ['stop', msg`止损`],
  ['stop_limit', msg`止损限价`],
]
export const tabOf = (type: OrderType): EntryTab => (type === 'market' || type === 'limit' ? type : 'conditional')
export const isOrderType = (value: unknown): value is OrderType => ORDER_TYPES.some(([id]) => id === value)
export const typeName = (type: OrderType): string => textOf(ORDER_TYPES.find(([id]) => id === type)?.[1] ?? type)

export type TicketDraft = {
  side: Side
  type: OrderType
  qty: string
  price: string
  stopPrice: string
  takeProfit: string
  stopLoss: string
  /** 有效期；不给是 GTC。只有限价带（市价、止损、止损限价网关都不收：条件单触发后按各自规则走，OKX 的条件单没有有效期入参）。 */
  tif?: Tif
}

export const needsPrice = (type: OrderType) => type === 'limit' || type === 'stop_limit'
export const needsStop = (type: OrderType) => type === 'stop' || type === 'stop_limit'
/** 这种单有有效期可选（#1046）：只有直接挂在簿上的限价单；市价单立即成交，条件单触发前不在簿上、场所不收有效期（#1757 独立审 B1）。 */
export const hasTif = (type: OrderType) => type === 'limit'

/** 能不能随入场单带止盈止损：条件单（止损、止损限价）不带，照 TradingView（用户 2026-10-18 定，#387）。 */
export const exitsAllowed = (type: OrderType) => type === 'market' || type === 'limit'

const blank = (text: string) => text.trim() === ''

/** 表单 → 请求；缺必填项返回提示。 */
export function ticketRequest(account: string, instrument: string, draft: TicketDraft): OrderRequest | string {
  if (blank(draft.qty)) return t`填数量`
  if (needsPrice(draft.type) && blank(draft.price)) return t`填限价`
  if (needsStop(draft.type) && blank(draft.stopPrice)) return t`填触发价`
  return {
    account,
    instrument,
    side: draft.side,
    type: draft.type,
    qty: draft.qty.trim(),
    ...(needsPrice(draft.type) ? { price: draft.price.trim() } : {}),
    ...(needsStop(draft.type) ? { stopPrice: draft.stopPrice.trim() } : {}),
    ...(blank(draft.takeProfit) || !exitsAllowed(draft.type) ? {} : { takeProfit: draft.takeProfit.trim() }),
    ...(blank(draft.stopLoss) || !exitsAllowed(draft.type) ? {} : { stopLoss: draft.stopLoss.trim() }),
    ...(draft.tif === undefined || draft.tif === 'GTC' || !hasTif(draft.type) ? {} : { tif: draft.tif }),
  }
}

/** 一句话描述一张请求（提交后的回显）：「买 1 · 限价 @60000」。 */
export function describeRequest(request: OrderRequest): string {
  const side = request.side === 'buy' ? t`买` : t`卖`
  const price =
    request.type === 'limit'
      ? t` @${String(request.price)}`
      : request.type === 'stop'
        ? t` 触发 ${String(request.stopPrice)}`
        : request.type === 'stop_limit'
          ? t` 触发 ${String(request.stopPrice)} 限价 ${String(request.price)}`
          : ''
  const bracket = [
    request.takeProfit ? t`止盈 ${request.takeProfit}` : '',
    request.stopLoss ? t`止损 ${request.stopLoss}` : '',
  ]
    .filter(Boolean)
    .join(t`，`)
  return t`${side} ${request.qty} · ${typeName(request.type)}${price}${bracket ? t`（${bracket}）` : ''}`
}

/** 价格、数量框边上的 − / +：按步长走一格（步长 0 按 1 走），空框从 base 起（base 不在格子上时第一下先对齐）；走到 0 或以下、框里不是数，回 null（按钮不动）。 */
export function stepValue(value: string, base: string | null, step: string, direction: 1 | -1): string | null {
  const from = parseDec(value.trim() === '' ? (base ?? '') : value.trim())
  const size = parseDec(step)
  if (!from || !size) return null
  const unit = size.isZero() ? size.plus(1) : size
  // 不在步长整数倍上的先对齐到格子上（往走的方向取整），再走
  const snapped = from
    .div(unit)
    .integerValue(direction === 1 ? D.ROUND_CEIL : D.ROUND_FLOOR)
    .times(unit)
  const next = snapped.eq(from) ? snapped.plus(unit.times(direction)) : snapped
  return next.gt(0) ? next.toFixed() : null
}

/** 这张单按什么价估：限价单与止损限价单用限价，止损单用触发价，市价单用最新价。 */
export function entryOf(type: OrderType, draft: Pick<TicketDraft, 'price' | 'stopPrice'>, last: string | null) {
  const text = type === 'market' ? last : type === 'stop' ? draft.stopPrice : draft.price
  return text === null ? null : parseDec(text.trim())
}

/**
 * 计划（J06「面板算出风险 R」）：按入场价估，止盈到了赚多少、止损到了亏多少、盈亏比几 R。
 * 金额 = 价差 × 数量 × 合约面值；止盈止损在错的一边时金额是负的（照样显示，Gateway 下单时会拒）。
 * R = 止盈金额 ÷ 止损金额，只在两边都在对的一边时算（风险不是正数就没有 R）。缺价是 null，不猜。
 */
export type TicketPlan = { reward: Dec | null; risk: Dec | null; r: Dec | null }

export function planOf(input: {
  side: Side
  entry: Dec | null
  qty: string
  contractSize: string
  takeProfit: string | null
  stopLoss: string | null
}): TicketPlan {
  const qty = parseDec(input.qty.trim())
  const size = parseDec(input.contractSize) ?? parseDec('1')!
  const sign = input.side === 'buy' ? 1 : -1
  const leg = (price: string | null, toward: 1 | -1) => {
    const target = price === null ? null : parseDec(price.trim())
    if (!target || !input.entry || !qty) return null
    return target
      .minus(input.entry)
      .times(qty)
      .times(size)
      .times(sign * toward)
  }
  const reward = leg(input.takeProfit, 1)
  const risk = leg(input.stopLoss, -1)
  const r = reward && risk && risk.gt(0) && reward.gt(0) ? reward.div(risk) : null
  return { reward, risk, r }
}

/** 手续费估算：成交额 × 按比例的佣金 + 数量 × 每单位的固定额（回放账户开户时设的两项，同 Gateway 的回放撮合）。 */
export function feeOf(notional: Dec, qty: Dec, rate: string, perUnit: string): Dec {
  return notional.times(parseDec(rate) ?? 0).plus(qty.times(parseDec(perUnit) ?? 0))
}

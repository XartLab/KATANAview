// SPDX-License-Identifier: AGPL-3.0-only
import type { OrderRequest } from '@katanaview/execution'
import type { OrderType, Side } from '@katanaview/ledger'

// 下单面板的纯函数（#253）：表单 → 下单请求。字段和订单类型照 TradingView 的下单面板（Order Ticket，2026-10-11 读自帮助中心
// support/solutions/43000691889：市价、限价、止损、止损限价，数量默认 1，外汇 1000；止盈止损可以跟着入场单一起设）。
// 这里只把空格子变成「没有」、给必填项写人话的提示；价格是不是最小价位的整数倍、止盈止损在不在对的一边，由 Gateway 校验（唯一的校验处）。

export const ORDER_TYPES: readonly (readonly [OrderType, string])[] = [
  ['market', '市价'],
  ['limit', '限价'],
  ['stop', '止损'],
  ['stop_limit', '止损限价'],
]
export const isOrderType = (value: unknown): value is OrderType => ORDER_TYPES.some(([id]) => id === value)
export const typeName = (type: OrderType): string => ORDER_TYPES.find(([id]) => id === type)?.[1] ?? type

export type TicketDraft = {
  side: Side
  type: OrderType
  qty: string
  price: string
  stopPrice: string
  takeProfit: string
  stopLoss: string
}

export const needsPrice = (type: OrderType) => type === 'limit' || type === 'stop_limit'
export const needsStop = (type: OrderType) => type === 'stop' || type === 'stop_limit'

const blank = (text: string) => text.trim() === ''

/** 表单 → 请求；缺必填项返回提示。 */
export function ticketRequest(account: string, instrument: string, draft: TicketDraft): OrderRequest | string {
  if (blank(draft.qty)) return '填数量'
  if (needsPrice(draft.type) && blank(draft.price)) return '填限价'
  if (needsStop(draft.type) && blank(draft.stopPrice)) return '填触发价'
  return {
    account,
    instrument,
    side: draft.side,
    type: draft.type,
    qty: draft.qty.trim(),
    ...(needsPrice(draft.type) ? { price: draft.price.trim() } : {}),
    ...(needsStop(draft.type) ? { stopPrice: draft.stopPrice.trim() } : {}),
    ...(blank(draft.takeProfit) ? {} : { takeProfit: draft.takeProfit.trim() }),
    ...(blank(draft.stopLoss) ? {} : { stopLoss: draft.stopLoss.trim() }),
  }
}

/** 一句话描述一张请求（提交后的回显）：「买 1 · 限价 @60000」。 */
export function describeRequest(request: OrderRequest): string {
  const side = request.side === 'buy' ? '买' : '卖'
  const price =
    request.type === 'limit'
      ? ` @${request.price}`
      : request.type === 'stop'
        ? ` 触发 ${request.stopPrice}`
        : request.type === 'stop_limit'
          ? ` 触发 ${request.stopPrice} 限价 ${request.price}`
          : ''
  const bracket = [
    request.takeProfit ? `止盈 ${request.takeProfit}` : '',
    request.stopLoss ? `止损 ${request.stopLoss}` : '',
  ]
    .filter(Boolean)
    .join('，')
  return `${side} ${request.qty} · ${typeName(request.type)}${price}${bracket ? `（${bracket}）` : ''}`
}

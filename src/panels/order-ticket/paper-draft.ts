// SPDX-License-Identifier: AGPL-3.0-only
import type { OrderDraft } from '@katana-ui/react/blocks'
import { canon, D, dec, validQuantity, floorLot, isMultiple, parseDec, type Dec } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import type { OrderRequest } from '../../execution/client'
import { ticketRequest } from '../kit/order/order-ticket-model'

type PaperContext = {
  account: string
  instrument: string
  /** 一张对应的基础币数，qtyStep 按基础币计。 */
  contractSize: string
  qtyStep: string
  minQty?: string
  tickSize: string
  min?: string
  balance?: string
}

// 行情目录的 number 经 String 后，小步长可能写成 1e-8。网关只收普通十进制。
function measure(text: string): Dec | null {
  if (!Number.isFinite(Number(text))) return null
  return /^\d+(?:\.\d+)?e-\d+$/i.test(text) ? dec(text) : parseDec(text)
}

// KatanaUI v0.8.0 sizing-model.ts 已按张数步长向下取整，order-ticket.tsx 的比例止盈止损已按 tick 取整。
// 只校正一个 Number.EPSILON 的相对尾差，不把用户填错的价或量擅自改成相邻一档。步长为 0 沿用台账规则。
function aligned(value: Dec, step: Dec): string | null {
  if (!value.isFinite() || !value.gt(0)) return null
  if (isMultiple(value, step)) return canon(value)
  const nearest = value.div(step).integerValue(D.ROUND_HALF_UP).times(step)
  return nearest.gt(0) &&
    nearest
      .minus(value)
      .abs()
      .lte(value.times(String(Number.EPSILON)))
    ? canon(nearest)
    : null
}

export function paperRequest(draft: OrderDraft, context: PaperContext): OrderRequest | string {
  const size = measure(context.contractSize)
  const lot = measure(context.qtyStep)
  const tick = measure(context.tickSize)
  if (!size?.gt(0) || !lot?.gte(0) || !tick?.gte(0)) return t`品种规格不完整`
  const value = dec(String(draft.contracts)).times(size)
  const rounded = aligned(value, lot)
  const qty =
    context.min === undefined
      ? validQuantity(
          rounded ? dec(rounded) : value,
          lot,
          dec(context.minQty ?? context.qtyStep),
          context.balance ? dec(context.balance) : undefined,
        )
        ? (rounded ?? canon(value))
        : null
      : value.isInteger() &&
          value.gt(0) &&
          value.eq(
            floorLot(
              value,
              lot,
              dec(context.min),
              draft.side === 'sell' && context.balance ? dec(context.balance) : undefined,
            ),
          )
        ? canon(value)
        : null
  if (qty === null) return t`数量须为正数且符合数量步长`
  const quoted = (value: number | undefined) => (value === undefined ? '' : aligned(dec(String(value)), tick))
  const price = draft.type === 'limit' ? quoted(draft.price) : ''
  const takeProfit = quoted(draft.takeProfit)
  const stopLoss = quoted(draft.stopLoss)
  if (price === null || takeProfit === null || stopLoss === null) return t`价格须为正数且符合最小价位`
  const request = ticketRequest(context.account, context.instrument, {
    side: draft.side,
    type: draft.type,
    qty,
    price,
    stopPrice: '',
    takeProfit,
    stopLoss,
    takeProfitTrigger: draft.triggerPrice,
    stopLossTrigger: draft.triggerPrice,
  })
  return typeof request === 'string' ? request : { ...request, reduceOnly: draft.reduceOnly }
}

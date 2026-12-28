// SPDX-License-Identifier: AGPL-3.0-only
import { exitPnl } from '@katana-ui/react/blocks'
import { t } from '@lingui/core/macro'
import { pnlText } from '../position-pnl'
import { entrySideHint, entrySideOk } from '../trade-actions'
import { linePrice, priceText } from '../trade-overlay'
import type { TicketDraftField, TicketDraftProps } from './order-layer-contract'

export const ticketDraggable = (step: number) => Number.isFinite(step) && step > 0

/** 只看价，不按屏幕上下判方向。另一条腿决定了方向才约束正在拖的腿。 */
export function ticketSide(entry: number, tp: number | null, sl: number | null): 'buy' | 'sell' | null {
  if (tp !== null && tp !== entry) return tp > entry ? 'buy' : 'sell'
  if (sl !== null && sl !== entry) return sl < entry ? 'buy' : 'sell'
  return null
}

export function ticketDrag(
  draft: NonNullable<TicketDraftProps['draft']>,
  field: TicketDraftField,
  price: number,
  step: number,
): { ok: boolean; body: string } {
  const entry = linePrice(draft.price)
  if (!ticketDraggable(step) || entry === null || !Number.isFinite(price) || price <= 0)
    return { ok: false, body: draft.qty }
  const tp = linePrice(draft.takeProfit)
  const sl = linePrice(draft.stopLoss)
  if (field === 'price' || field === 'stopPrice') {
    const side = ticketSide(entry, tp, sl)
    if (
      side &&
      ((tp !== null && !entrySideOk({ side, price }, 'takeProfit', tp)) ||
        (sl !== null && !entrySideOk({ side, price }, 'stopLoss', sl)))
    )
      return { ok: false, body: t`入场价不能越过止盈止损` }
    return { ok: !draft.market, body: draft.qty }
  }
  const take = field === 'takeProfit'
  if (price === entry || (take ? sl : tp) === entry) return { ok: false, body: t`不能等于入场价` }
  const fixed = ticketSide(entry, take ? null : tp, take ? sl : null)
  if (fixed && !entrySideOk({ side: fixed, price: entry }, field, price))
    return { ok: false, body: entrySideHint({ side: fixed }, field) }
  const side = ticketSide(entry, take ? price : null, take ? null : price)
  const long = side === 'buy'
  // 跳数只用数量的符号指示多空，不依赖用户是否已经填数量。
  const distance = pnlText('ticks', {
    qty: long ? '1' : '-1',
    avgPrice: draft.price,
    price: priceText(price),
    tick: priceText(step),
    money: null,
  })
  return { ok: true, body: `${long ? t`多` : t`空`} · ${distance.text}` }
}

// 票据与图表共用 KatanaUI 的净盈亏算法，按基础币记量。图上只展示草稿估算，不把它当成成交回报。
export function draftExitText(
  draft: NonNullable<TicketDraftProps['draft']>,
  leg: 'takeProfit' | 'stopLoss',
  price: number,
  step: number,
  moving: boolean,
) {
  const feedback = ticketDrag(draft, leg, price, step)
  const entry = linePrice(draft.price)
  if (!draft.paper || entry === null) return moving ? feedback.body : draft.qty
  if (!feedback.ok) return '⚠ ' + feedback.body
  const side = ticketSide(entry, leg === 'takeProfit' ? price : null, leg === 'stopLoss' ? price : null)
  if (!side) return feedback.body
  const spec = draft.paper
  const basis = {
    qty: side === 'buy' ? '1' : '-1',
    avgPrice: draft.price,
    price: priceText(price),
    tick: priceText(step),
    money: null,
  }
  const percent = pnlText('percent', basis).text
  const quantity = Number(draft.qty)
  const net =
    quantity > 0 ? exitPnl(side, entry, price, quantity, { contractValue: 1, lotSize: spec.lotSize }, spec.fees) : null
  const amount =
    net !== null && Number.isFinite(net)
      ? pnlText('money', { ...basis, money: { amount: priceText(net), currency: spec.currency } }).text
      : null
  if (moving) return [feedback.body, percent, amount].filter(Boolean).join(' · ')
  return [side === 'buy' ? t`多` : t`空`, amount ?? percent].join(' · ')
}

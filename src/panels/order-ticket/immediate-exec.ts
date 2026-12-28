// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pre-trade immediate execution detector for limit and stop orders (ATAS #844).
 *
 * Flags crossing limit orders (buy >= ask/last, sell <= bid/last) and
 * already-triggered stop orders (buy stop <= last, sell stop >= last) before
 * submission so traders are warned when a resting order will execute immediately.
 */
import { parseDec, type OrderType, type Side } from '@katanaview/ledger'
import type { TopOfBook } from '../kit/order/order-ticket-offset'

/** Reason why a non-market order would execute or trigger immediately. */
export type ImmediateExecutionReason = 'limit_crosses_book' | 'stop_already_triggered'

/** Structured pre-trade immediate execution warning for one ticket side. */
export interface ImmediateExecutionWarning {
  readonly side: Side
  readonly reason: ImmediateExecutionReason
  readonly orderPrice: string
  readonly referencePrice: string
}

/** Input fields required to check immediate execution risk for a candidate order. */
export interface ImmediateExecutionInput {
  readonly side: Side
  readonly type: OrderType
  readonly price: string
  readonly stopPrice: string
  readonly last: string | null
  readonly book: TopOfBook | null
}

/**
 * Evaluates whether a limit or stop order would immediately cross the book or
 * trigger against current market quotes.
 */
export function detectImmediateExecution(input: ImmediateExecutionInput): ImmediateExecutionWarning | null {
  if (input.type === 'market') return null

  if (input.type === 'limit') {
    const orderPx = parseDec(input.price.trim())
    const bookRef =
      input.side === 'buy'
        ? input.book?.ask !== null && input.book?.ask !== undefined
          ? String(input.book.ask)
          : input.last
        : input.book?.bid !== null && input.book?.bid !== undefined
          ? String(input.book.bid)
          : input.last
    const refPx = bookRef !== null ? parseDec(bookRef) : null
    if (!orderPx || !refPx) return null
    const crosses = input.side === 'buy' ? orderPx.gte(refPx) : orderPx.lte(refPx)
    if (!crosses) return null
    return {
      side: input.side,
      reason: 'limit_crosses_book',
      orderPrice: orderPx.toFixed(),
      referencePrice: refPx.toFixed(),
    }
  }

  const stopPx = parseDec(input.stopPrice.trim())
  const refPx = input.last !== null ? parseDec(input.last) : null
  if (!stopPx || !refPx) return null
  const triggered = input.side === 'buy' ? stopPx.lte(refPx) : stopPx.gte(refPx)
  if (!triggered) return null
  return {
    side: input.side,
    reason: 'stop_already_triggered',
    orderPrice: stopPx.toFixed(),
    referencePrice: refPx.toFixed(),
  }
}

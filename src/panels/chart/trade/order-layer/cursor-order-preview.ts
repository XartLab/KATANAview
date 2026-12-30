// SPDX-License-Identifier: AGPL-3.0-only
/**
 * ATAS Chart Trader cursor-price order type inference (ATAS #842 / #845).
 *
 * Maps a cursor price relative to the current market price and trade direction
 * to the corresponding Limit, Stop, or Stop-Limit order preview alongside
 * signed tick distance.
 */
import { D, parseDec, type OrderType, type Side } from '@katanaview/ledger'
import { ticksFrom, type TopOfBook } from '../../../kit/order/order-ticket-offset'

// ATAS X「Trading settings」2026-12-29 截图 tradeset-00，单位为最小价位。
export const DEFAULT_CHART_SLIPPAGE = 5

/** Floating order preview computed from the user's chart cursor position. */
export interface ChartCursorOrderPreview {
  readonly side: Side
  readonly orderType: Exclude<OrderType, 'market'>
  readonly price: string
  readonly marketPrice: string
  readonly tickDelta: number | null
}

/** Input parameters for inferring a chart-trader cursor order preview. */
export interface ChartCursorOrderInput {
  readonly side: Side
  readonly cursorPrice: string
  readonly marketPrice: string | null
  readonly tick: string
  readonly stopLimit?: boolean
}

/**
 * Infers the ATAS Chart Trader order type from cursor price vs. market price:
 * - Buy below market -> Buy Limit; Buy at/above market -> Buy Stop (or Stop Limit)
 * - Sell above market -> Sell Limit; Sell at/below market -> Sell Stop (or Stop Limit)
 */
export function inferChartCursorOrder(input: ChartCursorOrderInput): ChartCursorOrderPreview | null {
  const cursor = parseDec(input.cursorPrice.trim())
  const market = input.marketPrice !== null ? parseDec(input.marketPrice.trim()) : null
  if (!cursor || !cursor.gt(0) || !market || !market.gt(0)) return null

  const tickSize = parseDec(input.tick.trim())
  const snapped =
    tickSize && tickSize.gt(0) ? cursor.div(tickSize).integerValue(D.ROUND_HALF_UP).times(tickSize) : cursor
  if (!snapped.gt(0)) return null

  const isLimit = input.side === 'buy' ? snapped.lt(market) : snapped.gt(market)
  const orderType: Exclude<OrderType, 'market'> = isLimit ? 'limit' : input.stopLimit === true ? 'stop_limit' : 'stop'

  return {
    side: input.side,
    orderType,
    price: snapped.toFixed(),
    marketPrice: market.toFixed(),
    tickDelta: ticksFrom(snapped.toFixed(), market.toFixed(), input.tick),
  }
}

export type CursorOrder = Pick<ChartCursorOrderPreview, 'side' | 'price' | 'orderType'>

/** ATAS X「Trading from chart」（2026-12-29）。先对齐，再按盘口分边，等距才看最新价。 */
export function cursorOrders(
  price: number,
  last: number | null,
  tick: string,
  book: TopOfBook | null,
  fixed: boolean,
  stopLimit: boolean,
): [CursorOrder, CursorOrder] | null {
  const bid = book?.bid
  const ask = book?.ask
  const market = !fixed && bid && ask && bid > 0 && ask > bid ? new D(bid).plus(ask).div(2) : last
  if (market === null) return null
  const buy = inferChartCursorOrder({
    side: 'buy',
    cursorPrice: new D(price).toFixed(),
    marketPrice: typeof market === 'number' ? new D(market).toFixed() : market.toFixed(),
    tick,
    stopLimit,
  })
  if (!buy) return null
  const atMarket = buy.price === buy.marketPrice
  if (atMarket && last === null) return null
  const below = atMarket ? Number(buy.price) <= Number(last) : buy.orderType === 'limit'
  const stop = stopLimit ? 'stop_limit' : 'stop'
  const left: CursorOrder = { side: 'buy', price: buy.price, orderType: below ? 'limit' : stop }
  const right: CursorOrder = { side: 'sell', price: buy.price, orderType: below ? stop : 'limit' }
  return fixed || below ? [left, right] : [right, left]
}

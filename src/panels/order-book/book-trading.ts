// SPDX-License-Identifier: AGPL-3.0-only
import { moved, type DomAction } from '../ledger-tables/click-orders'
import type { BookFrame } from './book-model'
type Point = { x: number; y: number }
/**
 * 点一行下什么单：左键挂限价（买盘行买、卖盘行卖）；止损反过来，买盘行在市价下方，只能是卖出止损，卖盘行是买入止损。
 * 跟图上、热力图的左买右卖是同一个结果。
 */
export function bookPress(
  start: Point,
  frame: BookFrame,
  side: 'ask' | 'bid',
  ticks: number,
  stop: boolean,
  ids: string[] | undefined,
) {
  const buy = (side === 'bid') !== stop
  let drag = false
  const move = (at: Point) => {
    drag ||= moved(start, at)
  }
  return {
    move,
    ticks,
    release(at: Point, target: () => number | null): DomAction | null {
      move(at)
      if (!drag)
        return {
          type: 'place',
          seq: 0,
          ticks,
          column: buy ? 'bids' : 'asks',
          requireValidStop: true,
          bidTicks: frame.bidTicks,
          askTicks: frame.askTicks,
          chosen: { side: buy ? 'buy' : 'sell', kind: stop ? 'stop' : 'limit' },
        }
      if (!ids) return null
      const price = target()
      return price !== null && price !== ticks ? { type: 'move', seq: 0, ids, ticks: price } : null
    },
  }
}

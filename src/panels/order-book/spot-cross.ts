// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import type { OrderBook } from '@katanaview/chart'
import { canon, dec, parseDec, ZERO, type Dec } from '@katanaview/ledger'

export type Quotes = Pick<OrderBook, 'time' | 'bids' | 'asks'>
export const copyDepth = (book: Quotes): Quotes => ({
  time: book.time,
  bids: new Map(book.bids),
  asks: new Map(book.asks),
})
type Pair = { instrument: Instrument; book: Quotes }
export const spotPair = (s: Instrument) =>
  s.category === 'crypto' &&
  s.product === 'spot' &&
  !s.delaySeconds &&
  !!s.base &&
  !!s.quote &&
  s.base !== s.quote &&
  (!s.unitOfMeasure || s.unitOfMeasure === s.base)
export const canCross = (a: Instrument, b: Instrument) =>
  spotPair(a) && spotPair(b) && a.venue === b.venue && a.base !== b.base && a.quote === b.quote

// 只按可见档逐档消耗。盘口数量是基础币，手续费假设从该段收到的币种扣。
function sweep({ instrument, book }: Pair, sell: boolean, amount: Dec, feeBp: Dec) {
  const levels = [...(sell ? book.bids : book.asks)].sort(([a], [b]) => (sell ? b - a : a - b))
  const step = parseDec(String(instrument.qtyStep))
  let spent = ZERO,
    gross = ZERO,
    count = 0
  for (const [price, available] of levels) {
    if (spent.gte(amount)) break
    const p = dec(String(price))
    const room = amount.minus(spent)
    const max = sell ? room : room.div(p)
    let qty = max.lt(available) ? max : dec(String(available))
    if (step?.gt(0)) qty = qty.dividedToIntegerBy(step).times(step)
    if (qty.lte(0)) continue
    const value = qty.times(p)
    if (!sell && value.gt(room)) continue
    spent = spent.plus(sell ? qty : value)
    gross = gross.plus(sell ? value : qty)
    count++
  }
  const qty = sell ? spent : gross
  const below = qty.gt(0) && instrument.minQty !== undefined && qty.lt(instrument.minQty)
  if (below) {
    spent = ZERO
    gross = ZERO
    count = 0
  }
  const fee = gross.times(feeBp).div(10000)
  const received = gross.minus(fee)
  return {
    instrument: instrument.ref,
    from: sell ? instrument.base : instrument.quote,
    to: sell ? instrument.quote : instrument.base,
    count,
    below,
    price: spent.gt(0) ? canon(sell ? gross.div(spent) : spent.div(gross)) : null,
    spent: canon(spent),
    received: canon(received),
    fee: canon(fee),
    left: canon(amount.minus(spent)),
  }
}

// 只比较同场所的现货。时间由同一个行情源提供，过期或断档不能把旧的一段和新的一段拼起来。
export function spotCross(first: Pair, second: Pair, amount: string, fees: string, now: number) {
  if (!canCross(first.instrument, second.instrument)) return { issue: 'pair' } as const
  const size = parseDec(amount),
    bp = parseDec(fees)
  if (!size?.gt(0) || !bp || bp.lt(0) || bp.gte(10000)) return { issue: 'input' } as const
  for (const { book } of [first, second]) {
    if (book.time === null) return { issue: 'waiting' } as const
    if (!Number.isFinite(now) || !Number.isFinite(book.time) || now - book.time > 5000 || book.time > now + 1000)
      return { issue: 'stale' } as const
    if ([...book.bids, ...book.asks].some(([p, q]) => !(p > 0 && q > 0 && Number.isFinite(p) && Number.isFinite(q))))
      return { issue: 'invalid' } as const
    if (book.bids.size && book.asks.size && Math.max(...book.bids.keys()) >= Math.min(...book.asks.keys()))
      return { issue: 'invalid' } as const
  }
  const sell = sweep(first, true, size, bp)
  const buy = sweep(second, false, dec(sell.received), bp)
  const rate = dec(buy.spent).gt(0)
    ? canon(dec(buy.received).div(buy.spent).times(sell.received).div(sell.spent))
    : null
  return { issue: null, sell, buy, rate } as const
}

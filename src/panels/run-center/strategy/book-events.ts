// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import type { CostFill } from './execution-cost'
import { done, type ExecutionRow } from './execution-monitor'
import { orderMismatch, type ExecutionBook, type WindowSpec } from './interval-cost'

export type BookEvent = { kind: 'ack' | 'first' | 'last' | 'latest'; time: number }

// 只认选中分支自己的确认和成交，不用行情成交时间、母单结束时间或最近心跳代替。
export function bookEvents(
  w: WindowSpec,
  rows: readonly ExecutionRow[],
  row: ExecutionRow,
  fills: readonly CostFill[],
) {
  const { submittedAt, ackAt, endTime, instrumentId } = row.order
  const events: BookEvent[] = []
  if (
    row.conflict ||
    instrumentId !== w.instrument ||
    submittedAt == null ||
    !Number.isSafeInteger(submittedAt) ||
    submittedAt < w.start ||
    submittedAt > w.end
  )
    return events
  const closed = done(row.order)
  const end = Math.min(w.end, endTime ?? (closed ? row.last : null) ?? w.end)
  const inOrder = (time: number | undefined | null): time is number =>
    time != null && Number.isSafeInteger(time) && time > submittedAt && time <= end
  let first = Infinity,
    last = -Infinity
  if (fills.length && !orderMismatch(w, rows, row, fills)) {
    for (const fill of fills) {
      first = Math.min(first, fill.time!)
      last = Math.max(last, fill.time!)
    }
  }
  if (inOrder(ackAt) && ackAt < first) events.push({ kind: 'ack', time: ackAt })
  if (inOrder(first)) events.push({ kind: 'first', time: first })
  if (last !== first && inOrder(last)) events.push({ kind: closed ? 'last' : 'latest', time: last })
  return events
}

type Frame = { source: { id: string }; instrument: string; time: number; book: ExecutionBook | null }

// 用同样的已成量读取两帧的可见对手盘。只衡量市场深度，不把成交后的挂单视作当时可成交的报价。
function visible(book: ExecutionBook, buy: boolean, quantity: string | null) {
  const qty = parseDec(quantity)
  let depth = ZERO,
    covered = ZERO,
    amount = ZERO
  for (const level of buy ? book.asks : book.bids) {
    const size = dec(String(level.amount))
    depth = depth.plus(size)
    if (!qty?.gt(covered)) continue
    const left = qty.minus(covered)
    const take = size.lt(left) ? size : left
    covered = covered.plus(take)
    amount = amount.plus(take.times(String(level.price)))
  }
  return {
    mid: book.mid,
    spread: canon(dec(String(book.quote.ask)).minus(String(book.quote.bid))),
    depth: canon(depth),
    covered: qty?.gt(0) ? canon(covered) : null,
    average: qty?.gt(0) && covered.eq(qty) ? canon(amount.div(qty)) : null,
  }
}

export function bookEventDelta(start: Frame, event: Frame, time: number, buy: boolean, quantity: string | null) {
  if (
    !start.book ||
    !event.book ||
    event.source !== start.source ||
    start.instrument !== event.instrument ||
    start.book.instrument !== start.instrument ||
    event.book.instrument !== event.instrument ||
    start.time !== start.book.time ||
    time !== event.time ||
    time !== event.book.time ||
    time <= start.time
  )
    return null
  const before = visible(start.book, buy, quantity)
  const after = visible(event.book, buy, quantity)
  const diff = (key: keyof typeof before) => {
    const from = before[key],
      to = after[key]
    return from !== null && to !== null ? canon(dec(to).minus(from)) : null
  }
  return {
    before,
    after,
    delta: { mid: diff('mid'), spread: diff('spread'), depth: diff('depth'), average: diff('average') },
  }
}

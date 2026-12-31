// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO, type Dec } from '@katanaview/ledger'
import { formatDate } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone'
import type { ExecutionBook, ExecutionSample } from './interval-cost'

type RecordAtStart = { sample: ExecutionSample; book: ExecutionBook | null | undefined }

// 同源盘口只消费实际挂单。买入占用计价资金，卖出检查可用持仓，均不包含手续费。
function sweep(levels: ExecutionBook['asks'], qty: Dec, limit: Dec | null, side: 'buy' | 'sell') {
  let need = qty,
    amount = ZERO
  for (const level of levels) {
    const price = dec(String(level.price))
    if (limit && (side === 'buy' ? price.gt(limit) : price.lt(limit))) return 'limit' as const
    const available = dec(String(level.amount))
    const use = available.lt(need) ? available : need
    amount = amount.plus(use.times(price))
    need = need.minus(use)
    if (need.isZero()) return amount
  }
  return 'depth' as const
}

function quoteAt(record: RecordAtStart, qty: Dec, cash: Dec | null, position: Dec | null) {
  const { sample, book } = record
  const w = sample.window
  if (!book || !w || book.time !== w.start || book.instrument !== w.instrument || !parseDec(book.mid)?.gt(0))
    return 'missing' as const
  const limit = parseDec(w.limit)
  if (w.limit !== null && !limit?.gt(0)) return 'missing' as const
  const buy = sweep(book.asks, qty, w.side === 'buy' ? limit : null, 'buy')
  const sell = sweep(book.bids, qty, w.side === 'sell' ? limit : null, 'sell')
  if (typeof buy === 'string') return buy
  if (typeof sell === 'string') return sell
  if ((cash && buy.gt(cash)) || (position && qty.gt(position))) return 'funds' as const
  const bp = buy.minus(sell).times(10000).div(qty.times(book.mid))
  return { bp, ask: canon(buy.div(qty)), bid: canon(sell.div(qty)), order: sample.row.order }
}

// 只比较当前实例同品种、同方向和同计价币的可核对母单。每一笔母单权重相同。
// 分位数用最近秩，便于直接追到产生这个观测值的那张委托。
export function quotedDistribution(
  records: readonly RecordAtStart[],
  instrument: string,
  side: 'buy' | 'sell',
  currency: string,
  zone: DisplayZone,
  quantity: string,
  cashLimit: string,
  holdingLimit: string,
) {
  const size = parseDec(quantity),
    cash = parseDec(cashLimit),
    position = parseDec(holdingLimit)
  if (
    !size?.gt(0) ||
    !size.div(2).gt(0) ||
    (cashLimit !== '' && !cash?.gte(0)) ||
    (holdingLimit !== '' && !position?.gte(0))
  )
    return null
  const days = new Map<string, RecordAtStart[]>()
  for (const record of records) {
    const { sample } = record
    const w = sample.window
    const spec = sample.fills[0]?.spec
    if (
      sample.issue ||
      !w ||
      w.instrument !== instrument ||
      w.side !== side ||
      spec?.quote !== currency ||
      spec.kind === 'future' ||
      spec.kind === 'inverse' ||
      sample.row.order.parentClientId ||
      sample.row.order.parentLedgerId ||
      w.start !== sample.row.order.submittedAt
    )
      continue
    const day = formatDate(w.start, zone)
    const group = days.get(day) ?? []
    group.push(record)
    days.set(day, group)
  }
  return [...days]
    .sort(([a], [b]) => b.localeCompare(a))
    .flatMap(([day, group]) =>
      [size.div(2), size, size.times(2)].map((qty) => {
        const skipped = { missing: 0, depth: 0, limit: 0, funds: 0 }
        const quotes = group
          .flatMap((record) => {
            const value = quoteAt(record, qty, cash, position)
            if (typeof value === 'string') {
              skipped[value]++
              return []
            }
            return [value]
          })
          .sort((a, b) => a.bp.comparedTo(b.bp) ?? 0)
        const at = (percent: number) => quotes[Math.ceil((percent * quotes.length) / 100) - 1] ?? null
        return { day, qty: canon(qty), total: group.length, covered: quotes.length, skipped, p50: at(50), p95: at(95) }
      }),
    )
}

// SPDX-License-Identifier: AGPL-3.0-only
import { TRADE_WINDOW_MAX_MS, type TradeArchive } from '../warehouse/trade-archive.ts'

// 「这一刻之前最近的一笔成交价」（运行中心成交与成本，#1992）：引擎策略的成交没有下单时的到达价，页面事后来问服务自己存的逐笔成交。
//   POST /data-status/trades/before  {items: [{instrument, at}]}（1–50 个）→ {results: [{instrument, at, price, time}]}
// 只读、按批、限量：每个只读 [at − 5 秒, at − 1 毫秒] 这一小段，永远不返回 at 及之后的成交；读不到（没录这个品种、那 5 秒没成交）是 price: null。

export const PRIOR_WINDOW_MS = 5000
export const PRIOR_BATCH_MAX = 50

export type PriorItem = { instrument: string; at: number }
export type PriorResult = PriorItem & { price: string | null; time: number | null }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseTradeWindow(body: unknown) {
  if (!isRecord(body)) return null
  const { instrument, start, end } = body
  if (typeof instrument !== 'string' || !instrument || instrument.trim() !== instrument || instrument.length > 128)
    return null
  if (
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end)
  )
    return null
  if (start < 0 || end < start || end > 8_640_000_000_000_000 || end - start > TRADE_WINDOW_MAX_MS) return null
  return { instrument, start, end }
}

export function parsePriorItems(body: unknown): PriorItem[] | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null
  const { items } = body
  if (items.length === 0 || items.length > PRIOR_BATCH_MAX) return null
  const out: PriorItem[] = []
  for (const item of items) {
    if (!isRecord(item)) return null
    const { instrument, at } = item
    if (typeof instrument !== 'string' || instrument === '' || instrument.length > 128) return null
    if (!Number.isSafeInteger(at) || (at as number) <= 0) return null
    out.push({ instrument, at: at as number })
  }
  return out
}

export async function priorTrades(
  archive: Pick<TradeArchive, 'trades'>,
  items: readonly PriorItem[],
): Promise<PriorResult[]> {
  const results: PriorResult[] = []
  for (const { instrument, at } of items) {
    const rows = await archive.trades(instrument, at - PRIOR_WINDOW_MS, at - 1)
    const last = rows.at(-1)
    results.push(
      last
        ? { instrument, at, price: String(Number(last.price.toFixed(10))), time: last.time }
        : { instrument, at, price: null, time: null },
    )
  }
  return results
}

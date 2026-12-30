// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from '../service/local-service'

// 运行中心「成交与成本」问本机服务：这个品种、这一刻之前 5 秒内最近一笔成交价（POST /data-status/trades/before，
// 服务的 data-status/trade-price.ts）。服务的包不进前端依赖图，响应的形状在这里自己校验，不认的当没有；连不上服务是 null。

export type PriorTradeItem = { instrument: string; at: number }
export type PriorTradeResult = PriorTradeItem & { price: string | null; time: number | null }

/** 一次最多几个：同服务的 PRIOR_BATCH_MAX。 */
export const PRIOR_TRADE_BATCH = 50

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parsePriorTradeReply(value: unknown): PriorTradeResult[] | null {
  if (!isRecord(value) || !Array.isArray(value.results)) return null
  return value.results.flatMap((item): PriorTradeResult[] => {
    if (!isRecord(item) || typeof item.instrument !== 'string' || typeof item.at !== 'number') return []
    const found = typeof item.price === 'string' && typeof item.time === 'number'
    if (!found && (item.price !== null || item.time !== null)) return []
    return [
      {
        instrument: item.instrument,
        at: item.at,
        price: found ? (item.price as string) : null,
        time: found ? (item.time as number) : null,
      },
    ]
  })
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createPriorTradeClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  return async (items: readonly PriorTradeItem[]): Promise<PriorTradeResult[] | null> => {
    const at = await endpoint().catch(() => null)
    if (!at) return null
    const out: PriorTradeResult[] = []
    for (let from = 0; from < items.length; from += PRIOR_TRADE_BATCH) {
      try {
        const batch = items.slice(from, from + PRIOR_TRADE_BATCH)
        const res = await fetchImpl(`${at.url}/data-status/trades/before`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: batch }),
        })
        const reply = res.ok ? parsePriorTradeReply(await res.json().catch(() => null)) : null
        // 服务按请求顺序逐条回复。少一行、错品种或用到了未来的价格，都要能重新查询。
        if (
          !reply ||
          reply.length !== batch.length ||
          reply.some(
            ({ instrument, at, price, time }, i) =>
              instrument !== batch[i].instrument ||
              at !== batch[i].at ||
              (price !== null &&
                (time === null ||
                  !Number.isSafeInteger(time) ||
                  time >= at ||
                  time < at - 5000 ||
                  !Number.isFinite(Number(price)) ||
                  Number(price) <= 0)),
          )
        )
          return null
        out.push(...reply)
      } catch {
        return null
      }
    }
    return out
  }
}

const stamp = z.number().int().nonnegative().safe()
const bounds = { from: stamp, to: stamp }
const quote = z.object({
  bid: z.number().positive(),
  ask: z.number().positive(),
  bidSize: z.number().nonnegative(),
  askSize: z.number().nonnegative(),
})
const archivedWindow = z
  .object({
    trades: z
      .array(
        z.object({
          id: z.string().min(1),
          time: stamp,
          price: z.number().positive().finite(),
          amount: z.number().positive().finite(),
          side: z.enum(['buy', 'sell', 'unknown']),
          before: quote.optional(),
          after: quote.optional(),
        }),
      )
      .max(100000),
    coverage: z
      .object({
        from: stamp,
        rest: z.enum(['complete', 'filling', 'lost', 'end']),
        lost: z.object(bounds).optional(),
        gaps: z.array(z.object({ ...bounds, lost: z.boolean() })),
      })
      .nullable(),
  })
  .nullable()

// 本机存档和在线源各自独立核对。只在本机没有这份存档时回退，绝不拼接两条行情。
export async function archivedTrades(
  { instrument, start, end }: { instrument: string; start: number; end: number },
  signal: AbortSignal,
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const at = await endpoint()
  if (!at) return null
  const res = await fetchImpl(`${at.url}/data-status/trades/window`, {
    method: 'POST',
    signal,
    headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ instrument, start, end }),
  })
  if (res.status === 404) return null
  if (res.status === 413) return 'limit' as const
  if (!res.ok) throw Error(String(res.status))
  const data = archivedWindow.parse(await res.json())
  if (data?.trades.some((t) => t.time < start || t.time > end)) throw Error('trade time out of range')
  return data
}

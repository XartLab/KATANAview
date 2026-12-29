// SPDX-License-Identifier: AGPL-3.0-only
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
    const at = await endpoint()
    if (!at) return null
    const out: PriorTradeResult[] = []
    for (let from = 0; from < items.length; from += PRIOR_TRADE_BATCH) {
      try {
        const res = await fetchImpl(`${at.url}/data-status/trades/before`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: items.slice(from, from + PRIOR_TRADE_BATCH) }),
        })
        const reply = res.ok ? parsePriorTradeReply(await res.json().catch(() => null)) : null
        if (!reply) return null
        out.push(...reply)
      } catch {
        return null
      }
    }
    return out
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// #3033，2026-12-23 核对 utahub 的 src/serve.rs、src/venues/okx/stream.rs 与本机 GET /market。
// 只读已订品种。UTA 的 REST 兜底每秒取一次，按这个周期合读所有订阅，请求超过一轮就放弃。
const POLL_MS = 1000
// 沿用 UTA 的 IDLE_DEAD。updated_ms 也会被逐笔刷新，报价和盘口还要各验自己的交易所时间。
const IDLE_MS = 45_000
const recent = (time: number) => {
  const age = Date.now() - time
  return age >= 0 && age <= IDLE_MS
}
const ts = z
  .string()
  .regex(/^\d+$/)
  .refine((s) => recent(Number(s)))
const decimal = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .refine((s) => Number.isFinite(Number(s)))
const positive = decimal.refine((s) => Number(s) > 0)
const ticker = z.object({
  instId: z.string(),
  ts,
  last: positive,
  open24h: positive,
  vol24h: decimal,
  volCcy24h: decimal,
})
// books5 与 REST 的 sz=5 都是独立快照，REST 的簿只有外层的品种键。
const level = z
  .tuple([positive, positive])
  .rest(z.unknown())
  .transform(([price, size]) => ({ price, size }))
const side = z.array(level).min(1).max(5)
const book = z
  .object({ instId: z.string().optional(), ts, bids: side, asks: side })
  .refine(({ bids, asks }) => {
    const prices = [...bids.toReversed(), ...asks].map((row) => Number(row.price))
    return prices.every((price, i) => i === 0 || price > prices[i - 1])
  })
const instrument = z.object({
  updated_ms: z.number().int().refine(recent),
  ticker: ticker.optional().catch(undefined),
  book: book.optional().catch(undefined),
})
const market = z.object({ source: z.enum(['ws', 'rest']), instruments: z.record(z.string(), z.unknown()) })

type Listener = (snapshot: z.infer<typeof instrument>) => void
export type UtaMarket = {
  subscribe(instId: string, on: Listener): () => void
  close(): void
}

export function createUtaMarket(port: string | undefined): UtaMarket | undefined {
  if (!port || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) return
  const url = `http://127.0.0.1:${port}/market`
  const listeners = new Set<{ instId: string; on: Listener }>()
  let active: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false

  async function read(signal: AbortSignal) {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(POLL_MS)]),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return
    }
    const result = market.safeParse(await response.json())
    if (result.success) return result.data.instruments
  }

  async function poll(signal: AbortSignal) {
    // 本机 UTA 未启动或暂时没有有效行情，不改变 OKX 自己的连接状态。
    const rows = await read(signal).catch(() => undefined)
    if (signal.aborted) return
    timer = setTimeout(() => void poll(signal), POLL_MS)
    if (!rows) return
    for (const { instId, on } of listeners) {
      if (rows[instId] === undefined) continue
      const row = instrument.safeParse(rows[instId])
      if (!row.success) continue
      const { ticker, book } = row.data
      if (ticker && ticker.instId !== instId) continue
      if (book?.instId !== undefined && book.instId !== instId) continue
      on(row.data)
    }
  }

  function stop() {
    listeners.clear()
    clearTimeout(timer)
    active?.abort()
    active = undefined
  }

  return {
    subscribe(instId, on) {
      if (closed) return () => {}
      const listener = { instId, on }
      listeners.add(listener)
      if (!active) {
        active = new AbortController()
        void poll(active.signal)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) stop()
      }
    },
    close() {
      closed = true
      stop()
    },
  }
}

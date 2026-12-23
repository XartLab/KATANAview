// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// #3033，2026-12-23 核对 utahub 的 src/serve.rs、src/venues/okx/stream.rs 与本机 GET /market。
// UTA 的 REST 兜底每秒取一次，按这个周期合读所有订阅，请求超过一轮就放弃。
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
const book = z.object({ instId: z.string().optional(), ts, bids: side, asks: side }).refine(({ bids, asks }) => {
  const prices = [...bids.toReversed(), ...asks].map((row) => Number(row.price))
  return prices.every((price, i) => i === 0 || price > prices[i - 1])
})
const instrument = z.object({
  updated_ms: z.number().int().refine(recent),
  ticker: ticker.optional().catch(undefined),
  book: book.optional().catch(undefined),
})
const market = z.object({ source: z.enum(['ws', 'rest', 'none']), instruments: z.record(z.string(), z.unknown()) })

type Listener = (snapshot: z.infer<typeof instrument>) => void
export type UtaMarket = {
  subscribe(instId: string, on: Listener): () => void
  close(): void
}

// serve.rs 的 MarketOnly 才能改变订阅。完整网关的 subscribe 同时改变可交易品种，不能调用。
const marketOnly = z.object({ venue: z.literal('okx'), trading: z.literal(false) })
const change = z.object({ subscribed: z.array(z.string()).optional(), instruments: z.array(z.string()) })
// venues/okx/mod.rs valid_symbol、gateway.rs check_symbols。read_request 总共收 16 KiB，
// 每个合约名至多 54 字节，加 JSON 引号和逗号，256 个仍有 1 KiB 以上留给头部。
const BATCH = 256
const symbol = /^([A-Z0-9]{1,24})-([A-Z0-9]{1,24})(?:-SWAP)?$/

// 同一端口的连接、盘口和自选共用一份订阅；服务端是集合，没有按客户端计数。
const feeds = new Map<string, ReturnType<typeof createFeed>>()

function createFeed(base: string) {
  const listeners = new Set<{ instId: string; on: Listener }>()
  const owned = new Set<string>()
  const waiting = new Map<string, number>()
  let active: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let idleSince: number | undefined

  async function request(path: string, instruments?: string[], signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(POLL_MS)
    const response = await fetch(base + path, {
      method: instruments ? 'POST' : 'GET',
      ...(instruments && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instruments }) }),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (response.ok) return response.json() as Promise<unknown>
    await response.body?.cancel()
  }

  const wanted = () => new Set(Array.from(listeners, (item) => item.instId))
  async function update(path: '/subscribe' | '/unsubscribe', ids: string[]) {
    for (let i = 0; i < ids.length; i += BATCH) {
      const adding = path === '/subscribe'
      if (!marketOnly.safeParse(await request('/info')).success) return
      const current = wanted()
      const batch = ids.slice(i, i + BATCH).filter((id) => current.has(id) === adding)
      if (!batch.length) continue
      const result = change.safeParse(await request(path, batch))
      if (!result.success) return
      const carried = new Set(result.data.instruments)
      for (const id of batch) {
        if (!adding) {
          if (!carried.has(id)) owned.delete(id)
        } else if (carried.has(id)) {
          // subscribed 只列本次实际新增项，不能把 UTA 启动参数或其他客户端的订阅退掉。
          if (result.data.subscribed?.includes(id)) owned.add(id)
          waiting.set(id, Date.now())
        }
      }
    }
  }

  async function read(signal: AbortSignal) {
    const result = market.safeParse(await request('/market', undefined, signal))
    if (signal.aborted || !result.success) return
    const rows = result.data.instruments
    const quoting = new Set<string>()
    for (const { instId, on } of listeners) {
      if (rows[instId] === undefined) continue
      const row = instrument.safeParse(rows[instId])
      if (!row.success) continue
      const { ticker, book } = row.data
      if (ticker && ticker.instId !== instId) continue
      if (book?.instId !== undefined && book.instId !== instId) continue
      if (ticker) quoting.add(instId)
      on(row.data)
    }
    // UTA 重启、清空订阅时自动补齐。首帧到来之前按源的空闲周期等待，避免空转重订。
    const missing = [...wanted()].filter((id) => {
      // 实测退订后在途的最后一帧盘口会重新写入 /market。不能据此判定报价仍在订阅。
      if (quoting.has(id)) {
        waiting.delete(id)
        return false
      }
      const since = waiting.get(id)
      return since === undefined || !recent(since)
    })
    await update('/subscribe', missing)
  }

  async function poll() {
    running = true
    if (listeners.size) {
      active = new AbortController()
      await read(active.signal).catch(() => waiting.clear())
      active = undefined
    }
    // POST 不能随最后一个监听者一起中断，先拿到本次新增回执再决定退哪些。
    const keep = wanted()
    for (const id of waiting.keys()) if (!keep.has(id)) waiting.delete(id)
    await update(
      '/unsubscribe',
      [...owned].filter((id) => !keep.has(id)),
    ).catch(() => undefined)
    running = false
    // 退订期间也可能移除剩余监听。短暂断线最多沿用源的一个空闲周期，不阻止进程退出。
    if (!listeners.size) {
      idleSince ??= Date.now()
      if (!owned.size || !recent(idleSince)) {
        feeds.delete(base)
        return
      }
    }
    timer = setTimeout(() => void poll(), POLL_MS)
    if (!listeners.size) timer.unref()
  }

  return (instId: string, on: Listener) => {
    const listener = { instId, on }
    listeners.add(listener)
    idleSince = undefined
    if (!running && !timer) void poll()
    return () => {
      if (!listeners.delete(listener) || listeners.size) return
      clearTimeout(timer)
      active?.abort()
      if (!running) void poll()
    }
  }
}

export function createUtaMarket(port: string | undefined): UtaMarket | undefined {
  if (!port || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) return
  const base = `http://127.0.0.1:${port}`
  const stops = new Set<() => void>()
  let closed = false
  return {
    subscribe(instId, on) {
      const pair = symbol.exec(instId)
      if (closed || !pair || pair[1] === pair[2]) return () => {}
      const feed = feeds.get(base) ?? createFeed(base)
      feeds.set(base, feed)
      const stop = feed(instId, on)
      stops.add(stop)
      return () => {
        if (stops.delete(stop)) stop()
      }
    },
    close() {
      closed = true
      for (const stop of stops) stop()
      stops.clear()
    },
  }
}

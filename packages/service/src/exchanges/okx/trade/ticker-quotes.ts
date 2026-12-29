// SPDX-License-Identifier: AGPL-3.0-only
import type { OkxStream } from '../stream.ts'

// 到达价要的最新成交价与买一卖一（#1992）：订 OKX 公开的 tickers 通道（last 是最新成交价，bidPx、askPx 是买一卖一），
// 只订用得到的品种（下单检查、追踪到达价问到谁订谁，同一主题走 stream 的引用计数）。字段 last / bidPx / askPx / ts 读自 okx-api@3.2.6 的
// WsTicker 类型（2026-11-15 读），官方文档的推送频率待核对。每条记收到的时刻（我们的时钟，不用交易所的 ts：两边时钟对不齐）；
// 连接断了就清空：断线期间的价不再当作到达价（#1992 要求「断线后作废」），重连后下一帧推送才有。拿不到就是 null，不猜。

export type TickerQuote = { last: string | null; bid: string | null; ask: string | null; time: number }

export type TickerQuotes = {
  watch(instId: string): void
  get(instId: string): TickerQuote | null
  onPrice(listener: (instId: string) => void): () => void
  close(): void
}

const price = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' && Number(value) > 0 && Number.isFinite(Number(value)) ? value : null

export function createTickerQuotes(stream: OkxStream, now: () => number = () => Date.now()): TickerQuotes {
  const quotes = new Map<string, TickerQuote>()
  const listeners = new Set<(instId: string) => void>()
  const stops = new Map<string, () => void>()
  const unlink = stream.onLink((state) => {
    if (state === 'down') quotes.clear()
  })
  return {
    watch(instId) {
      if (stops.has(instId)) return
      stops.set(
        instId,
        stream.subscribe({ channel: 'tickers', instId }, (push) => {
          if (push.kind !== 'data') return
          for (const item of push.data as { last?: unknown; bidPx?: unknown; askPx?: unknown }[]) {
            const last = price(item.last)
            const bid = price(item.bidPx)
            const ask = price(item.askPx)
            if (last === null && (bid === null || ask === null)) continue
            const changed = last !== null && last !== quotes.get(instId)?.last
            quotes.set(instId, { last, bid, ask, time: now() })
            if (changed) for (const listener of listeners) listener(instId)
          }
        }),
      )
    },
    get: (instId) => quotes.get(instId) ?? null,
    onPrice(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    close() {
      listeners.clear()
      unlink()
      for (const stop of stops.values()) stop()
      stops.clear()
      quotes.clear()
    },
  }
}

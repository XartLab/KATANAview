// SPDX-License-Identifier: AGPL-3.0-only
import { frameMs, parseFrame } from '@katanaview/market/frames'
import type { Bar } from '@katanaview/market/wire/datafeed'
import type { ServedFeed } from '@katanaview/market/wire/source'
import type { PaperStrategy } from '@katanaview/market/wire/trading'
import type { PineBar } from '@katanaview/pine-wasm'
import { backoffDelay } from '../exchanges/backoff.ts'

export function endOf(input: PaperStrategy, time: number) {
  const duration = frameMs(input.interval)
  if (duration) return time + duration
  const date = new Date(time + 86_400_000)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + parseFrame(input.interval)!.n, 1)
}

export interface PaperBars {
  start(log: (message: string, error?: unknown) => void): () => void
  down(): boolean
  blocked(): boolean
  offline(close: number): boolean
  take(): PineBar[]
  close(): void
}

export function paperBars(
  feed: ServedFeed,
  input: PaperStrategy,
  cursor: () => number,
  now: () => number,
  ready: () => void,
  changed: () => void,
): PaperBars {
  const request = { symbol: input.instrument, interval: input.interval, adjust: input.adjust }
  const abort = new AbortController()
  const bars = new Map<number, PineBar>()
  const pending = new Map<number, Bar>()
  let latest = -Infinity
  let retryAt = Infinity
  let attempt = 0
  let disconnected = false
  let generation = 0
  let offlineThrough = cursor()
  let loading = false
  let next = Infinity
  let detach = () => {}
  const down = () => disconnected || attempt > 0
  function confirm(bar: Bar) {
    pending.delete(bar.time)
    const close = endOf(input, bar.time)
    if (close > cursor()) next = Math.min(next, close)
    bars.set(bar.time, [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume])
  }
  function add(bar: Bar, received: number) {
    if (bar.time < input.from) return
    if (bars.has(bar.time)) {
      const close = endOf(input, bar.time)
      if (close > cursor()) next = Math.min(next, close)
      return
    }
    // 无定稿位的源以收盘后第一条更新为准。若没有更新，下一根出现时定稿上一根。
    if (bar.time > latest) {
      latest = bar.time
      for (const old of pending.values()) if (old.time < latest && old.confirmed == null) confirm(old)
    }
    if (bar.confirmed === true || (bar.confirmed == null && (bar.time < latest || endOf(input, bar.time) <= received)))
      confirm(bar)
    else pending.set(bar.time, bar)
  }
  async function sync() {
    if (loading || disconnected || abort.signal.aborted || (attempt && now() < retryAt)) return
    loading = true
    const version = generation
    const through = now()
    try {
      const start = bars.size && cursor() > input.from ? Math.max(input.from, cursor() - input.intervalMs) : input.from
      let end = through
      do {
        const page = await feed.getBars({
          ...request,
          start,
          end,
          limit: Math.ceil((end - start) / input.intervalMs) + 1,
          signal: abort.signal,
        })
        if (abort.signal.aborted || version !== generation) return
        if (!page.length) break
        for (const bar of page) add(bar, through)
        const before = page[0]!.time - 1
        if (before >= end) break
        end = before
      } while (end >= start)
      offlineThrough = Math.max(offlineThrough, through)
      attempt = 0
      retryAt = Infinity
      changed()
    } catch (error) {
      if (abort.signal.aborted || version !== generation) return
      retryAt = now() + backoffDelay(attempt++, { baseMs: 1000, maxMs: 30000 })
      changed()
      throw error
    } finally {
      loading = false
      if (version !== generation && !disconnected) retryAt = now()
    }
    ready()
  }
  function start(log: (message: string, error?: unknown) => void) {
    const refresh = () => void sync().catch((error: unknown) => log('paper strategy history', error))
    detach = feed.subscribeBars(
      request,
      (bar, backfill) => {
        if (abort.signal.aborted || endOf(input, bar.time) <= cursor()) return
        add(bar, now())
        if (backfill) offlineThrough = Math.max(offlineThrough, Math.min(now(), endOf(input, bar.time)))
        else ready()
      },
      (live) => {
        if (abort.signal.aborted || disconnected === !live) return
        disconnected = !live
        generation++
        if (disconnected) next = Math.min(next, now())
        if (live) refresh()
        changed()
      },
      refresh,
    )
    refresh()
    return () => {
      if (retryAt <= now()) refresh()
      if (next <= now()) ready()
    }
  }
  return {
    start,
    down,
    blocked: () => loading || down() || abort.signal.aborted,
    offline: (close: number) => close <= offlineThrough,
    take() {
      if (next > now()) return []
      next = Infinity
      const closed: PineBar[] = []
      const at = now()
      for (const bar of bars.values()) {
        const end = endOf(input, bar[0])
        if (end <= at) closed.push(bar)
        else next = Math.min(next, end)
      }
      return closed.sort((a, b) => a[0] - b[0])
    },
    close() {
      abort.abort()
      detach()
    },
  }
}

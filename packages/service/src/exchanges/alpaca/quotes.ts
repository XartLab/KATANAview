// SPDX-License-Identifier: AGPL-3.0-only
// 自选与目录用的行情（Quote24h）：Alpaca 的快照接口 /v2/stocks/snapshots（一次取一批符号的最新成交、日线、前一日日线），按间隔轮询，不走 WebSocket：
// Basic 套餐 WebSocket 只能订 30 个符号（endpoints.ts 的出处），自选一多就爆，而且图表自己要用其中几个名额。
// 最新价 = 最新成交价；涨跌幅 = 对前一日收盘（prevDailyBar.c，已含拆股调整以外的原样收盘价）的百分数；成交额 = 当日成交量 × 当日成交量加权均价（近似，没有逐笔累成交额）；
// prevClose 给前一日收盘。盘前盘后最新成交价在变，日线不含盘前盘后（待核对），所以涨跌幅在扩展时段是「最新价对前一日收盘」。
// 全连接器一个调度器（不是每个订阅一个定时器）：所有订阅的符号合起来去重，每 10 秒轮询一次，每批最多 100 个符号（凭经验取，URL 长度与响应大小
// 没有 Alpaca 的出处，待定）；一轮的请求数只和不同符号的数量有关，不随订阅（面板）个数涨。数字都挂 #2012。
// 与历史 K 线分开预算：同一个限频桶里，快照只在桶已用不到 SNAPSHOT_CEILING（一半，待定）、没有人在排队、没被 429 暂停时才发，
// 否则这一轮跳过（不排队），历史取数永远有至少一半的额度。
// 取不到（没密钥、被拒、限频、预算让给历史）连续 STALE_ROUNDS（3，待定）轮以后，报给订阅者「行情中断」（onStatus false），
// 界面据此不再显示上一轮的价；之后取到了再报 true 并推新价。不拿旧价冒充当前价。

import type { Quote24h } from '@katanaview/market/instruments'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { feedText } from './feed-text.ts'
import { AlpacaError, type RestClient } from './rest.ts'
import { parseRef } from './symbols.ts'

export const QUOTES_INTERVAL_MS = 10_000
const BATCH = 100
/** 快照最多用掉限频桶的这一比例（待定，#2012）；其余留给历史 K 线与补数。 */
export const SNAPSHOT_CEILING = 0.5
/** 连续这么多轮没取到才报中断（待定，#2012）。 */
export const STALE_ROUNDS = 3

type Snapshot = {
  latestTrade?: { p?: unknown }
  dailyBar?: { v?: unknown; vw?: unknown }
  prevDailyBar?: { c?: unknown }
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function quoteOf(snapshot: Snapshot): Quote24h | null {
  const last = num(snapshot.latestTrade?.p) ?? num((snapshot as { dailyBar?: { c?: unknown } }).dailyBar?.c)
  if (last === null) return null
  const prev = num(snapshot.prevDailyBar?.c)
  const volume = num(snapshot.dailyBar?.v)
  const vwap = num(snapshot.dailyBar?.vw)
  return {
    last,
    changePercent: prev !== null && prev > 0 ? ((last - prev) / prev) * 100 : 0,
    quoteVolume: volume !== null && vwap !== null ? volume * vwap : 0,
    ...(prev !== null && prev > 0 ? { prevClose: prev } : {}),
  }
}

export type QuotesDeps = {
  rest: RestClient
  feed(): string | undefined
  intervalMs?: number
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

type Subscriber = {
  /** 交易所代码 → 品种 id。 */
  by: Map<string, string>
  onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void
  onStatus: ServedStatusListener | undefined
}

export function createQuotes(deps: QuotesDeps) {
  const now = deps.now ?? Date.now
  const subscribers = new Set<Subscriber>()
  let timer: ReturnType<typeof setInterval> | undefined
  let soon: ReturnType<typeof setTimeout> | undefined
  let running = false
  let missed = 0
  let stale = false
  let staleReason: ReturnType<typeof feedText.quotesStale> | undefined
  const abort = new AbortController()

  /** 现在快照能不能发：桶里有余量、没人排队、没被暂停。 */
  function budgetFree(): boolean {
    const state = deps.rest.limiter.state()
    return state.queued === 0 && state.pausedUntil <= now() && state.used < state.capacity * SNAPSHOT_CEILING
  }

  async function round() {
    if (running) return
    running = true
    try {
      const symbols = new Set<string>()
      for (const subscriber of subscribers) for (const symbol of subscriber.by.keys()) symbols.add(symbol)
      if (symbols.size === 0) return
      const list = [...symbols]
      const got = new Map<string, Snapshot>()
      let failure: unknown = null
      for (let at = 0; at < list.length; at += BATCH) {
        if (!budgetFree()) {
          failure ??= new AlpacaError('rate_limited', '额度让给历史行情')
          break
        }
        try {
          const body = (await deps.rest.get(
            'data',
            '/v2/stocks/snapshots',
            { symbols: list.slice(at, at + BATCH).join(','), feed: deps.feed() },
            abort.signal,
          )) as Record<string, Snapshot> | null
          if (typeof body === 'object' && body !== null)
            for (const [symbol, snapshot] of Object.entries(body)) if (snapshot) got.set(symbol, snapshot)
        } catch (error) {
          if (abort.signal.aborted) return
          failure ??= error
          break
        }
      }
      if (failure === null) {
        missed = 0
      } else {
        missed += 1
        deps.log?.('Alpaca 快照没取到', failure)
        if (missed >= STALE_ROUNDS && !stale) {
          stale = true
          staleReason = feedText.quotesStale(failure instanceof Error ? failure.message : 'unknown')
          for (const subscriber of subscribers) subscriber.onStatus?.(false, staleReason)
        }
      }
      for (const subscriber of Array.from(subscribers)) {
        const out = new Map<string, Quote24h>()
        for (const [symbol, ref] of subscriber.by) {
          const snapshot = got.get(symbol)
          const quote = snapshot ? quoteOf(snapshot) : null
          if (quote) out.set(ref, quote)
        }
        if (out.size > 0) subscriber.onQuotes(out)
      }
      if (failure === null && stale) {
        stale = false
        staleReason = undefined
        for (const subscriber of subscribers) subscriber.onStatus?.(true)
      }
    } finally {
      running = false
    }
  }

  function soonRound() {
    clearTimeout(soon)
    soon = setTimeout(() => void round(), 0)
    soon.unref()
  }

  return {
    subscribe(
      refs: readonly string[],
      onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      const by = new Map<string, string>()
      for (const ref of refs) {
        const parsed = parseRef(ref)
        if (parsed) by.set(parsed.symbol, ref)
      }
      const subscriber: Subscriber = { by, onQuotes, onStatus }
      subscribers.add(subscriber)
      if (stale) onStatus?.(false, staleReason)
      if (!timer) {
        timer = setInterval(() => void round(), deps.intervalMs ?? QUOTES_INTERVAL_MS)
        timer.unref()
      }
      soonRound()
      return () => {
        subscribers.delete(subscriber)
        if (subscribers.size === 0) {
          clearInterval(timer)
          timer = undefined
          clearTimeout(soon)
          missed = 0
          stale = false
          staleReason = undefined
        }
      }
    },
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// 自选与目录用的行情（Quote24h）：Alpaca 的快照接口 /v2/stocks/snapshots（一次取一批符号的最新成交、日线、前一日日线），按间隔轮询，不走 WebSocket：
// Basic 套餐 WebSocket 只能订 30 个符号（endpoints.ts 的出处），自选一多就爆，而且图表自己要用其中几个名额。
// 最新价 = 最新成交价；涨跌幅 = 对前一日收盘（prevDailyBar.c，已含拆股调整以外的原样收盘价）的百分数；成交额 = 当日成交量 × 当日成交量加权均价（近似，没有逐笔累成交额）；
// prevClose 给前一日收盘。盘前盘后最新成交价在变，日线不含盘前盘后（待核对），所以涨跌幅在扩展时段是「最新价对前一日收盘」。
// 轮询间隔 10 秒：每个订阅一个定时器，一次请求取它全部符号（每批最多 100 个，凭经验取，URL 长度与响应大小没有 Alpaca 的出处，待定）：
// 每分钟 6 次 / 批，占限频（每分钟 200，用 80%）的零头；测量票 #2012 会量真实的限频余量。
// 取不到（没密钥、被拒、限频）的那一轮保留上一轮的数，状态通过 onStatus 报，不画假数。

import type { Quote24h } from '@katanaview/market'
import type { RestClient } from './rest.ts'
import { parseRef } from './symbols.ts'

export const QUOTES_INTERVAL_MS = 10_000
const BATCH = 100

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
  log?: (message: string, error?: unknown) => void
}

export function createQuotes(deps: QuotesDeps) {
  async function load(refs: readonly string[], signal?: AbortSignal): Promise<Map<string, Quote24h>> {
    const by = new Map<string, string>()
    for (const ref of refs) {
      const parsed = parseRef(ref)
      if (parsed) by.set(parsed.symbol, ref)
    }
    const symbols = [...by.keys()]
    const out = new Map<string, Quote24h>()
    for (let at = 0; at < symbols.length; at += BATCH) {
      const body = (await deps.rest.get(
        'data',
        '/v2/stocks/snapshots',
        { symbols: symbols.slice(at, at + BATCH).join(','), feed: deps.feed() },
        signal,
      )) as Record<string, Snapshot> | null
      if (typeof body !== 'object' || body === null) continue
      for (const [symbol, snapshot] of Object.entries(body)) {
        const ref = by.get(symbol)
        const quote = ref && snapshot ? quoteOf(snapshot) : null
        if (ref && quote) out.set(ref, quote)
      }
    }
    return out
  }

  return {
    subscribe(refs: readonly string[], onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void): () => void {
      const abort = new AbortController()
      let stopped = false
      const tick = () => {
        load(refs, abort.signal).then(
          (quotes) => {
            if (!stopped && quotes.size > 0) onQuotes(quotes)
          },
          (error: unknown) => {
            if (!stopped && !abort.signal.aborted) deps.log?.('Alpaca 快照没取到', error)
          },
        )
      }
      tick()
      const timer = setInterval(tick, deps.intervalMs ?? QUOTES_INTERVAL_MS)
      timer.unref()
      return () => {
        stopped = true
        abort.abort()
        clearInterval(timer)
      }
    },
  }
}

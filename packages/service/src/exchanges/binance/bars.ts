// SPDX-License-Identifier: AGPL-3.0-only
// K 线：历史（REST klines，分页往左取）和实时（kline 流）。
// 历史：币安 klines 带 endTime 不带 startTime 时返回「不晚于 endTime 的最近 limit 根」，正是 Datafeed.getBars 要的语义；
// 同时给 startTime 和 endTime 却是「从 startTime 往后取」，所以这里只用 endTime 一页一页往左翻（每页最多 1000 根），翻过 start 就停。
// 实时：订 <品种>@kline_<周期>，币安每 2 秒（U 本位 250ms）推一次正在走的那一根，收盘时推一次 x=true 的定稿。
// 重连：断开期间错过的柱，连上以后用 REST 从最后一根的开盘时间起补（rows 里第一根就是最后那根的最新样子），补的时候新来的实时柱先排着，补完按序放。

import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { PAGE_MAX, REST_PATHS, binanceInterval, weights } from './endpoints.ts'
import type { Market } from './market.ts'
import { BinanceError, withRetry } from './rest.ts'
import { streamName } from './streams.ts'
import type { StreamListener } from './stream-hub.ts'
import { feedText } from './trades.ts'
import { parseRef, type BinanceProduct } from './symbols.ts'

const UNIT_MS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  M: 31 * 86_400_000,
}

/** 币安周期（1m、4h、1M …）的毫秒数，月按最长的 31 天；认不得的返回 0。 */
export const intervalMs = (interval: string): number => {
  const unit = UNIT_MS[interval.slice(-1)]
  const count = Number(interval.slice(0, -1))
  return unit !== undefined && Number.isInteger(count) && count > 0 ? unit * count : 0
}

/** 一次 getBars 最多翻多少根（20 页）：防止「不限条数」的请求把权重耗光。 */
export const MAX_BARS_PER_CALL = 20_000

const num = (value: unknown): number => (typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN)

/** REST 的一行：[开盘时间, 开, 高, 低, 收, 量, 收盘时间, 成交额, 笔数, 主动买入量, 主动买入额, 忽略]。 */
export function barFromRow(row: unknown): Bar | null {
  if (!Array.isArray(row) || row.length < 10) return null
  const [time, open, high, low, close, volume, , , , buy] = row as unknown[]
  const bar: Bar = {
    time: num(time),
    open: num(open),
    high: num(high),
    low: num(low),
    close: num(close),
    volume: num(volume),
    buyVolume: num(buy),
  }
  return Object.values(bar).every(Number.isFinite) ? bar : null
}

/** kline 流的负载 → 柱；周期对不上或字段不全返回 null。 */
export function barFromStream(data: unknown, interval: string): Bar | null {
  const k = (data as { e?: unknown; k?: Record<string, unknown> } | null)?.k
  if ((data as { e?: unknown }).e !== 'kline' || !k || k.i !== interval) return null
  return barFromRow([k.t, k.o, k.h, k.l, k.c, k.v, k.T, k.q, k.n, k.V])
}

const sameBar = (a: Bar, b: Bar) =>
  a.time === b.time &&
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.close === b.close &&
  a.volume === b.volume &&
  a.buyVolume === b.buyVolume

export type BarsDeps = {
  markets: Record<BinanceProduct, Market>
  /** 这个 ref 是币安现在能交易的品种吗。 */
  known(ref: string): Promise<boolean>
  retryMs: number
  log?: (message: string, error?: unknown) => void
}

type Target = { product: BinanceProduct; symbol: string; interval: string }

export function createBars(deps: BarsDeps) {
  const target = (ref: string, frame: string): Target => {
    const parsed = parseRef(ref)
    if (!parsed) throw new Error(`不是币安的品种：${ref}`)
    const interval = binanceInterval(parsed.product, frame)
    if (!interval) throw new Error(`币安${parsed.product === 'perp' ? '永续' : '现货'}没有这个周期：${frame}`)
    return { ...parsed, interval }
  }

  async function fetchRows(
    at: Target,
    window: { startTime?: number; endTime?: number; limit: number },
    signal?: AbortSignal,
  ): Promise<Bar[]> {
    const body = await deps.markets[at.product].rest.get(
      REST_PATHS[at.product].klines,
      { symbol: at.symbol, interval: at.interval, ...window },
      weights.klines(at.product, window.limit),
      signal,
    )
    if (!Array.isArray(body)) throw new BinanceError('format', '币安的 K 线不是数组')
    return body.flatMap((row) => barFromRow(row) ?? [])
  }

  return {
    async getBars({ symbol, interval, start, end, limit, signal }: BarsRequest): Promise<Bar[]> {
      signal.throwIfAborted()
      const at = target(symbol, interval)
      if (!(limit > 0)) return []
      const want = Math.min(limit, MAX_BARS_PER_CALL)
      const pages: Bar[][] = []
      let total = 0
      let endTime = end
      while (total < want) {
        const size = Math.min(PAGE_MAX, want - total)
        const rows = await fetchRows(at, { ...(endTime === undefined ? {} : { endTime }), limit: size }, signal)
        if (rows.length === 0) break
        const kept = start === undefined ? rows : rows.filter((bar) => bar.time >= start)
        pages.unshift(kept)
        total += kept.length
        if (kept.length < rows.length || rows.length < size) break
        endTime = rows[0].time - 1
      }
      return pages.flat()
    },

    subscribeBars(
      request: { symbol: string; interval: string },
      onBar: (bar: Bar, backfill?: boolean) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      let at: Target
      try {
        at = target(request.symbol, request.interval)
      } catch (error) {
        onStatus?.(false, error instanceof Error ? error.message : feedText.unsupportedSubscription)
        return () => {}
      }
      const abort = new AbortController()
      let closed = false
      const startedAt = Date.now()
      let last: Bar | null = null
      let backfilling = false
      let again = false
      let queue: Bar[] = []

      const emit = (bar: Bar, backfill = false) => {
        if (closed || (last && (bar.time < last.time || sameBar(last, bar)))) return
        last = bar
        onBar(bar, backfill)
      }

      async function backfill() {
        if (backfilling) {
          again = true
          return
        }
        backfilling = true
        try {
          do {
            again = false
            // 订阅以后还一根都没收到过就断了：没有柱可接，从订阅那一刻所在的那根起补（面板的历史是订阅前取的，缺口从那里开始）。
            let cursor = last?.time ?? startedAt - intervalMs(at.interval)
            for (;;) {
              const rows = await withRetry(() => fetchRows(at, { startTime: cursor, limit: PAGE_MAX }, abort.signal), {
                attempts: 3,
                backoffMs: deps.retryMs,
                signal: abort.signal,
              })
              for (const bar of rows) emit(bar, true)
              if (rows.length < PAGE_MAX) break
              cursor = rows[rows.length - 1].time + 1
            }
          } while (again && !closed)
        } catch (error) {
          if (!closed) {
            deps.log?.('补 K 线失败', error)
            onStatus?.(
              true,
              /*i18n*/ {
                id: 'service.binance.barsBackfillFailed',
                message: '重连后补 K 线失败：{reason}（中间可能缺几根）',
                values: { reason: error instanceof Error ? error.message : feedText.unknownCause },
              },
            )
          }
        } finally {
          backfilling = false
          const waiting = queue
          queue = []
          for (const bar of waiting) emit(bar)
        }
      }

      const listener: StreamListener = {
        message(data) {
          const bar = barFromStream(data, at.interval)
          if (!bar) return
          if (backfilling) queue.push(bar)
          else emit(bar)
        },
        up(reconnected) {
          onStatus?.(true)
          if (reconnected) void backfill()
        },
        down(reason) {
          onStatus?.(false, reason)
        },
      }
      const stop = deps.markets[at.product]
        .stream('market')
        .subscribe(streamName.kline(at.symbol, at.interval), listener)
      // 币安对不存在的品种订阅也回成功、只是永远没有消息：另外核对一下，面板才有话可说。
      void deps.known(request.symbol).then(
        (found) => {
          if (!found && !closed) onStatus?.(false, feedText.unknown(request.symbol))
        },
        () => {},
      )
      return () => {
        closed = true
        abort.abort()
        stop()
      }
    },
  }
}

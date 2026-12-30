// SPDX-License-Identifier: AGPL-3.0-only
// QMT 账户的到达价（#2627）：桥不给行情，用服务里同一路 A 股公开行情的最新成交价。只用来记「下单那一刻市场在什么价」，不拦单、不参与风控。
// 每取到一轮就更新收到的时刻（价没变也算，watchQuotes）；断了、停牌、或者还是前一个交易日的价，就没有，不拿旧价顶替。

import type { VenueQuote } from '@katanaview/execution/venues'
import type { Quote24h } from '@katanaview/market/instruments'
import { localClock } from '@katanaview/market/rules'

type Subscribe = (
  refs: readonly string[],
  onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void,
  onStatus?: (live: boolean) => void,
) => () => void

/** 行情源：每取到一轮就推的优先，没有就用有变化才推的。 */
type Source = { watchQuotes?: Subscribe; subscribeQuotes?: Subscribe } | null

export type PublicQuotes = {
  watch(instrument: string): void
  get(instrument: string): VenueQuote | null
  close(): void
}

const dayOf = (time: number) => localClock(time, 'Asia/Shanghai').date

export function createPublicQuotes(
  source: () => Source,
  now: () => number = () => Date.now(),
  log: (message: string, error: unknown) => void = () => {},
): PublicQuotes {
  const seen = new Map<string, { price: string; time: number }>()
  const stops = new Map<string, () => void>()
  return {
    watch(instrument) {
      if (stops.has(instrument)) return
      // 手动选的行情源没了会当场抛错：当作没有行情，下单照走；不记进 stops，下次问到再订
      try {
        const from = source()
        const subscribe = from?.watchQuotes ?? from?.subscribeQuotes
        if (!subscribe) return
        stops.set(
          instrument,
          subscribe(
            [instrument],
            (quotes) => {
              const quote = quotes.get(instrument)
              if (!quote) return
              const at = now()
              const usable =
                quote.last > 0 &&
                quote.halted !== true &&
                (quote.quoteTime === undefined || dayOf(quote.quoteTime) === dayOf(at))
              if (usable) seen.set(instrument, { price: String(quote.last), time: at })
              else seen.delete(instrument)
            },
            (live) => {
              if (!live) seen.delete(instrument)
            },
          ),
        )
      } catch (error) {
        log(`${instrument} 的公开行情订不上，这次没有到达价`, error)
      }
    },
    get(instrument) {
      const last = seen.get(instrument)
      return last ? { book: null, last, mark: null } : null
    },
    close() {
      for (const stop of stops.values()) stop()
      stops.clear()
      seen.clear()
    },
  }
}

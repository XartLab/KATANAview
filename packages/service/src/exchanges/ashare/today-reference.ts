// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/market/datafeed'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { beijingDate } from './periods.ts'

// 今天这根一字板（开高低收同价，涨停、跌停封死）的参考昨收：用行情报价自带的昨收（腾讯报价第 5 位，交易所口径；除权除息日交易所给的就是
// 除权参考价，见 quotes.ts 开头）。历史柱和实时更新都带，实时的这一根一出来就带着，不会先画成按原始上一根比的颜色。
// 往日的参考价不在这里：由复权因子算（market 包 adjust.ts 的 stampReference）。取不到报价（断网、被限流）柱照常给、不带参考价，图上画中性色。
// 只写日线和日内线；周线、月线跟上一根比，不写。

export type TodayQuote = { prevClose: number; /** 报价所在的交易日（北京日期）。 */ date: string }

const SAME_DAY_BARS = /^(?:M|H)[1-9]\d*$|^D$/
/** 最后一根离现在超过这么久就不是「今天」（周末、长假休市时最后一个交易日也算今天；超过十天的当往日，不问报价）。 */
const TODAY_WINDOW = 10 * 86_400_000
const isFlat = (bar: Bar) => bar.open === bar.high && bar.high === bar.low && bar.low === bar.close

export function withTodayReference(
  feed: ServedFeed,
  quoteOf: (symbol: string, signal: AbortSignal) => Promise<TodayQuote | null>,
  now: () => number = Date.now,
): ServedFeed {
  const stamp = async (symbol: string, interval: string, bars: Bar[], signal: AbortSignal): Promise<Bar[]> => {
    if (!SAME_DAY_BARS.test(interval) || bars.length === 0) return bars
    if (now() - bars[bars.length - 1].time > TODAY_WINDOW) return bars
    const date = beijingDate(bars[bars.length - 1].time)
    const wanted = (bar: Bar) => isFlat(bar) && bar.referenceClose === undefined && beijingDate(bar.time) === date
    if (!bars.some(wanted)) return bars
    const quote = await quoteOf(symbol, signal).catch(() => null)
    if (!quote || quote.date !== date || !(quote.prevClose > 0)) return bars
    return bars.map((bar) => (wanted(bar) ? { ...bar, referenceClose: quote.prevClose } : bar))
  }
  return {
    ...feed,
    getBars: async (request) => stamp(request.symbol, request.interval, await feed.getBars(request), request.signal),
    subscribeBars(request, onBar, onStatus, onReset) {
      const abort = new AbortController()
      // 一根一根按到的顺序放出，不因为取报价让后到的先出。
      let chain: Promise<void> = Promise.resolve()
      const stop = feed.subscribeBars(
        request,
        (bar, backfill) => {
          chain = chain.then(async () => {
            const [stamped] = await stamp(request.symbol, request.interval, [bar], abort.signal)
            if (!abort.signal.aborted) onBar(stamped, backfill)
          })
        },
        onStatus,
        onReset,
      )
      return () => {
        abort.abort()
        stop()
      }
    },
  }
}

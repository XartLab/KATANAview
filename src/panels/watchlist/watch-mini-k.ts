// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { CARD_DAILY_BARS, cardCandles } from '../../analysis/rps-card'
import type { DataSource } from '../../connections/sources/sources'
import { mergeBar } from '../kit/paint/bar-flow'

// 与 RpsHoverCard 共用日 K 窗口及转换，只取日线。先订阅，历史返回后再并入先到的更新。
export function watchMiniK(
  source: DataSource,
  symbol: string,
  publish: (candles: ReturnType<typeof cardCandles>) => void,
) {
  const feed = source.feed()
  const abort = new AbortController()
  const query = { symbol, interval: 'D', adjust: source.adjust ? 'forward' : 'none' } as const
  let bars: Bar[] = []
  let waiting = true
  const stop = feed.subscribeBars(query, (bar) => {
    if (abort.signal.aborted) return
    bars = mergeBar(bars, bar, CARD_DAILY_BARS)
    if (!waiting) publish(cardCandles(bars))
  })
  void feed
    .getBars({ ...query, limit: CARD_DAILY_BARS, signal: abort.signal })
    .catch(() => [])
    .then((history) => {
      if (abort.signal.aborted) return
      bars = bars.reduce<Bar[]>((result, bar) => mergeBar(result, bar, CARD_DAILY_BARS), history.slice())
      waiting = false
      publish(cardCandles(bars))
    })
  return () => {
    abort.abort()
    stop()
  }
}

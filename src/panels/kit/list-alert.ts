// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 列表告警的判定（纯函数）。思路与规则照 OpenTrader 的 window/right-rail/watchlist/list-alerts.ts（MIT，eee20f8，2026-11-11 读）：
// 列表里的品种当日涨跌幅的绝对值到了幅度就响，每个品种每个交易日一次。改写成不带 Solid 的纯函数，已响的记录存在列表的 alert.fired 里
// （OpenTrader 存在 kv 里单独一份）；「日」由调用方给（交易所日历在界面这一头），这里只比字符串。
import { watchlistSymbols, type Watchlist } from './watchlists'

export type ListAlertQuote = { change: number; last: number }
export type ListAlertHit = { ref: string; change: number; last: number; key: string }

/** 已响记录的键：品种与日。 */
export const listAlertKey = (ref: string, day: string) => `${ref}:${day}`

/** 这一刻该响的品种：列表有生效的告警、品种的当日涨跌幅（百分点，ref → 值）到了幅度、今天还没响过。 */
export function listAlertHits(
  list: Watchlist,
  quotes: ReadonlyMap<string, ListAlertQuote>,
  dayOf: (ref: string) => string,
): ListAlertHit[] {
  const alert = list.alert
  if (!alert || alert.paused) return []
  const fired = new Set(alert.fired)
  const hits: ListAlertHit[] = []
  for (const ref of watchlistSymbols(list)) {
    const quote = quotes.get(ref)
    if (!quote || !Number.isFinite(quote.change) || Math.abs(quote.change) < alert.pct) continue
    const key = listAlertKey(ref, dayOf(ref))
    if (!fired.has(key)) hits.push({ ref, change: quote.change, last: quote.last, key })
  }
  return hits
}

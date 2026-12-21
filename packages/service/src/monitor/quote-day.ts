// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { isTradingDay, localClock, previousTradingDay } from '@katanaview/market/rules'

/**
 * 这一刻推来的行情属于哪个交易日（交易所时区），给日涨跌幅类告警换日用。行情本身不带日期，只能按时刻推：
 * - 有交易时段的（沪深京）：连续竞价开始以后是当天；之前（含周末、节假日）还是上一个交易日。开盘集合竞价那一段的价是虚拟匹配价，
 *   回 null，不判。
 * - 只知道时区的（美股等）：当地日期，opened 是 null。
 */
export function quoteDay(symbol: string, time: number): { day: string; opened: boolean | null } | null {
  const { venue } = parseSymbolRef(symbol)
  const rules = venue?.rules
  if (!rules) return { day: localClock(time, venue?.timeZone ?? 'UTC').date, opened: null }
  const { date, clock } = localClock(time, rules.timeZone)
  if (isTradingDay(date, rules.calendar)) {
    const starts = (phase: string) => rules.sessions.find((span) => span.phase === phase)?.from ?? '00:00'
    if (clock >= starts('continuous')) return { day: date, opened: true }
    if (clock >= starts('open_auction')) return null
  }
  return { day: previousTradingDay(date, rules.calendar), opened: false }
}

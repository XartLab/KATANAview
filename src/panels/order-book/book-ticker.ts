// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'

export const DAY_MINUTES = 24 * 60
const MINUTE = 60_000
export type DayRange = { high: number; low: number; volume: number }

// Quote24h 只有成交额，没有高低价。以行情时钟为准，取最近一个整分钟结束的 24h。
// 盘口价不能代替成交价，分钟缺口或尚未收盘的 K 线也不能算作全天数据。
export function dayRange(bars: readonly Bar[], now: number): DayRange | null {
  const end = Math.floor(now / MINUTE) * MINUTE
  let next = end - DAY_MINUTES * MINUTE
  let high = -Infinity
  let low = Infinity
  let volume = 0
  for (const bar of bars) {
    if (bar.time < next) continue
    if (bar.time >= end) break
    if (bar.time !== next) return null
    high = Math.max(high, bar.high)
    low = Math.min(low, bar.low)
    volume += bar.volume
    next += MINUTE
  }
  return next === end && [high, low, volume].every(Number.isFinite) ? { high, low, volume } : null
}

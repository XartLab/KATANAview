// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { beijingDate } from './rps-card'

/** 一根光柱是一天：从最低到最高（0..1，在这段日子里的位置），light 是成交多少（越多越亮）。 */
export type LightBar = { time: number; low: number; high: number; light: number; board: boolean }

/** 成交再少也看得清。 */
const DIM = 0.4
/** 一字板最高等于最低，也留一截。 */
const THIN = 0.05

/** 到 day 为止最近 count 天；最后 boards 天是连着的涨停。 */
export function lightBars(daily: readonly Bar[], day: string, boards: number, count = 60): LightBar[] {
  const bars = daily.filter((bar) => beijingDate(bar.time) <= day).slice(-count)
  if (bars.length === 0) return []
  const top = Math.max(...bars.map((bar) => bar.high))
  const bottom = Math.min(...bars.map((bar) => bar.low))
  const most = Math.max(0, ...bars.map((bar) => bar.volume ?? 0))
  const at = (price: number) => (top === bottom ? 1 : (price - bottom) / (top - bottom))
  return bars.map((bar, index) => {
    const high = Math.max(THIN, at(bar.high))
    return {
      time: bar.time,
      high,
      low: Math.min(at(bar.low), high - THIN),
      light: most > 0 ? DIM + (1 - DIM) * Math.sqrt((bar.volume ?? 0) / most) : 1,
      board: index >= bars.length - boards,
    }
  })
}

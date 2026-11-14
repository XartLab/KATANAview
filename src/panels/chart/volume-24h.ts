// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Bar } from '@katanaview/chart'
import { formatCompact } from '@katana-ui/react/quant/format'

// 图上柱算的「24H 成交量」（纯函数）。口径照 TradingView 内置指标 24-hour Volume：最近 24 小时的成交量（基础币的个数）之和，
// 对齐表第 129 行（docs/parity/tradingview.md）记的出处是 https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ ，
// 2026-10-22 这个环境连不上 tradingview.com，没读到原文，「窗口怎么切、柱跨窗口边界怎么算」待核对；下面的取法是我们自己定的。
// 取法：窗口 = 最后一根柱的结束时刻往前 24 小时；柱的开盘时刻落在窗口里就整根算（不按比例切柱）。

const DAY_MS = 24 * 3_600_000

export type Volume24h = {
  /** 窗口内成交量之和（基础币的个数）。 */
  total: number
  /** 实际算到的跨度（毫秒）：从窗口里第一根柱的开盘到最后一根的结束；数据够 24 小时就是 24 小时上下。 */
  coveredMs: number
  /** 图上的数据够不够 24 小时：窗口之前还有柱，或第一根正好在窗口起点。 */
  complete: boolean
}

/**
 * 最近 24 小时的成交量。柱不是定长的时间柱（月、年、Renko、tick 这类 intervalMs 为 null），或一根柱就超过 24 小时（周线），
 * 24 小时落在一根柱里切不开，没有这个数（null）；没有柱也是 null。日线刚好 24 小时，就是最后一根。
 * 数据不够 24 小时（刚上市、刚开图只加载了一部分）时按有的算，complete 为 false，coveredMs 是真正算到的跨度。
 */
export function volume24h(bars: readonly Bar[], intervalMs: number | null): Volume24h | null {
  const last = bars.at(-1)
  if (!last || intervalMs === null || !(intervalMs > 0) || intervalMs > DAY_MS) return null
  const end = last.time + intervalMs
  const start = end - DAY_MS
  let first = bars.length - 1
  while (first > 0 && bars[first - 1]!.time >= start) first -= 1
  let total = 0
  for (let index = first; index < bars.length; index += 1) total += bars[index]!.volume
  const head = bars[first]!.time
  return { total, coveredMs: end - head, complete: first > 0 || head <= start }
}

/** 只算到一部分时标签写算到哪：「5H 成交量」「40分 成交量」；够 24 小时是「24H 成交量」。 */
export function volume24hLabel(volume: Volume24h): string {
  if (volume.complete) return t`24H 成交量`
  const minutes = Math.max(1, Math.floor(volume.coveredMs / 60_000))
  return minutes >= 60 ? t`${Math.floor(minutes / 60)}H 成交量` : t`${minutes}分 成交量`
}

/** 读数：K / M / B 缩写，不带单位（数是基础币的个数）。 */
export const formatVolume24h = (volume: Volume24h): string => formatCompact(volume.total, 'base')

// SPDX-License-Identifier: AGPL-3.0-only
// 三大指数往日的涨跌幅（#3124）：本机没存过那天的指数表时，从日 K 算。每日数据汇总一次要看几十天，所以一个指数取一段、几十天共用。

import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { INDEX_SYMBOLS } from './daily-digest.ts'

/** 够每日数据汇总最长的一档（120 天）再多一根算第一天的涨跌。 */
export const INDEX_HISTORY_BARS = 130
const TTL = 600_000

export function createIndexHistory(options: {
  now: () => number
  /** 到 end（毫秒，含那天）为止的日 K，从早到晚。 */
  bars: (symbol: string, end: number) => Promise<readonly { time: number; close: number }[]>
}) {
  let cached: { at: number; changes: Promise<Map<string, DatasetRow[]>> } | null = null

  async function load(at: number): Promise<Map<string, DatasetRow[]>> {
    const days = new Map<string, DatasetRow[]>()
    const series = await Promise.all(
      Object.values(INDEX_SYMBOLS).map(async (symbol) => ({ symbol, bars: await options.bars(symbol, at) })),
    )
    for (const { symbol, bars } of series)
      bars.forEach((bar, index) => {
        const before = bars[index - 1]
        if (!before || !(before.close > 0)) return
        const date = new Date(bar.time).toISOString().slice(0, 10)
        days.set(date, [...(days.get(date) ?? []), { symbol, changePercent: (bar.close / before.close - 1) * 100 }])
      })
    return days
  }

  return {
    /** 那天三大指数的涨跌幅（%）；日 K 里没有那天是 null。 */
    async changes(date: string): Promise<readonly DatasetRow[] | null> {
      const at = options.now()
      if (!cached || at - cached.at >= TTL) {
        const changes = load(at)
        cached = { at, changes }
        // 没取到的不留着，下一次再取。
        changes.catch(() => {
          cached = null
        })
      }
      return (await cached.changes).get(date) ?? null
    },
  }
}

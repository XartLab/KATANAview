// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import type { DirectoryState } from '../../connections/sources/data-sources'
import { sortRows, type WatchRow } from '../kit/symbol/watchlist-model'
import type { WatchlistSort } from '../kit/symbol/watchlists'

// 目录的报价只提供参考值。保留缺价的品种，以便区别于正在等实时推送的品种。
export function referenceQuotes(
  refs: readonly string[],
  directory: (DirectoryState & { referenceRefs?: ReadonlySet<string> }) | null,
) {
  const result = new Map<string, Quote24h | null>()
  if (directory?.referenceRefs) {
    for (const ref of refs) {
      if (!directory.referenceRefs.has(ref)) continue
      const quote = directory.quotes.get(ref)
      result.set(ref, quote && Number.isFinite(quote.last) ? quote : null)
    }
  }
  return result
}

// 只在按价格排序时借用 last。涨跌、分组统计和跳价提示都不读目录的占位字段。
export function sortReferencePrices(
  rows: WatchRow[],
  sort: WatchlistSort | null,
  references: ReadonlyMap<string, Quote24h | null>,
) {
  const priced = rows.map((row) => {
    const quote = references.get(row.ref)
    return quote ? { ...row, data: quote } : row
  })
  return sortRows(priced, sort).map((row) => (references.has(row.ref) ? { ...row, data: null } : row))
}

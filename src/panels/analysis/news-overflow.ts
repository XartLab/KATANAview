// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { NEWS_BRIEF_ROWS } from './brief-request'

// 「让 Agent 写」前先问这一天一共有多少条新闻（news.days 的 total 行，参数同新闻来源：market、一天），
// 超过一次给的行数的部分写进请求（#2189 第 7 节「另有 N 条没给你」）。取不到是 null，由请求里照实写「没取到」，不当作没有。

type Query = (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>

export async function newsOverflow(query: Query | null, date: string, signal: AbortSignal): Promise<number | null> {
  if (!query) return null
  try {
    const table = await query('news.days', { market: 'cn', tradeDateFrom: date, tradeDateTo: date }, signal)
    const row = table.rows.find((item) => item.tradeDate === date && item.dimension === 'total')
    const total = typeof row?.count === 'number' ? row.count : 0
    return Math.max(0, total - NEWS_BRIEF_ROWS)
  } catch {
    return null
  }
}

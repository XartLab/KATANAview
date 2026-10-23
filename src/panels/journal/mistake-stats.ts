// SPDX-License-Identifier: AGPL-3.0-only
import { D, parseDec, type Dec, type Tag } from '@katanaview/ledger'
import type { TripRow } from './trips-view'

// 统计页「按错误类型」的算法（#577，#390）：输入是「交易」页过滤后的行（trips-view 的 tripRows），按错误类型分组。
// - 口径与统计页其他部分一致：只算已平的笔（进行中的盈亏只含已平的一段，不进胜率）；盈利 = 净盈亏 > 0，亏损 < 0，
//   等于 0 算平局：进笔数、不算盈利（journal-stats.ts 的口径）。一笔缺开仓的照列（它的净盈亏是配上的那一段，同「交易」页）。
// - 一笔带几个错误类型就在几行里各计一次，所以各行的合计会比实际重复；没打类型的归「没有错误类型」。
// - 不同币种分开算、不换算：一次只算 currency 这一种（统计页顶上的币种切换选哪种就是哪种）。

export type MistakeStat = {
  /** 错误类型的 id；没有错误类型的那一行是 null。 */
  id: string | null
  name: string
  trades: number
  wins: number
  /** 盈利笔数 ÷ 笔数；没有笔是 null。 */
  winRate: number | null
  net: Dec
  /** 净盈亏 ÷ 笔数；没有笔是 null。 */
  average: Dec | null
}

export function mistakeStats(
  rows: readonly TripRow[],
  tags: readonly Tag[],
  currency: string,
  noneName: string,
): MistakeStat[] {
  const known = new Set(tags.map((tag) => tag.id))
  const groups = new Map<string | null, TripRow[]>(tags.map((tag) => [tag.id, []]))
  groups.set(null, [])
  for (const row of rows) {
    if (row.status !== 'closed' || row.pnlCurrency !== currency) continue
    const ids = row.tagIds.filter((id) => known.has(id))
    for (const id of ids.length > 0 ? ids : [null]) groups.get(id)?.push(row)
  }
  const stat = (id: string | null, name: string): MistakeStat => {
    const list = groups.get(id) ?? []
    const net = list.reduce((sum, row) => sum.plus(parseDec(row.net) ?? D(0)), D(0))
    const wins = list.filter((row) => parseDec(row.net)?.gt(0)).length
    return {
      id,
      name,
      trades: list.length,
      wins,
      winRate: list.length ? wins / list.length : null,
      net,
      average: list.length ? net.div(list.length) : null,
    }
  }
  const result = tags.map((tag) => stat(tag.id, tag.name))
  const none = stat(null, noneName)
  return none.trades > 0 ? [...result, none] : result
}

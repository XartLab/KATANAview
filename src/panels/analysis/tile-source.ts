// SPDX-License-Identifier: AGPL-3.0-only
import type { FetchFreshness } from '../../analysis/fetching'
import { knownDataset } from '../../connections/sources/sources'
import type { Problem } from '../../i18n/problem'

// 看板一格的数据从哪来（#3124，用户 2026-12-25：「来源 为什么不能删掉」）：不再在报头和格底写一行，收进格头的 ⓘ。
// 平时格头什么都不多写；取数失败、用了备用来源时 ⓘ 变成警示加两三个字，表不全时只换颜色，过期由旁边的新鲜度徽标写。
// 写的是这一次真正给数的那家（表的 source.provider），不是清单里第一个声明了这个数据集的。

export type TileSource = {
  /** 数据集编号；没有编号的按名字。 */
  dataset: string | null
  name: string
  /** 真正给数的那家（编号）；一次都没取到是 null。 */
  provider: string | null
  /** 几秒刷新一次；只取一次的是 null。 */
  seconds: number | null
  /** 是不是官方接口；数据集不认识是 null。 */
  official: boolean | null
  lastSuccessAt: number | null
  /** 用了备用来源时的口径差。 */
  fallback: string | null
  /** 这张表不全的原因。 */
  incomplete: string | null
  /** 最近这一次没取到的原因（之后又取到了就没有）。 */
  error: Problem | null
  /** error 说的是本来就没有（那天没存过、非交易日），不是取坏了。 */
  absent: boolean
}

/** 一格里取的数据集各一行（同一个数据集不同参数的合成一行，留最要紧的那条），按第一次出现的先后。 */
export function tileSources(queries: readonly FetchFreshness[]): TileSource[] {
  const found = new Map<string, TileSource>()
  for (const query of queries) {
    const failing =
      query.lastErrorAt !== null && (query.lastSuccessAt === null || query.lastErrorAt > query.lastSuccessAt)
    const next: TileSource = {
      dataset: query.dataset,
      name: query.name,
      provider: query.origin?.provider ?? null,
      seconds: query.periodMs === null ? null : Math.round(query.periodMs / 1000),
      official: query.dataset === null ? null : (knownDataset(query.dataset)?.spec.origin.official ?? null),
      lastSuccessAt: query.lastSuccessAt,
      fallback: query.origin?.fallback ?? null,
      incomplete: query.origin?.incomplete ?? null,
      error: failing ? query.lastError : null,
      absent: failing && query.absent === true,
    }
    const key = query.dataset ?? query.name
    const before = found.get(key)
    found.set(
      key,
      before
        ? {
            ...before,
            provider: before.provider ?? next.provider,
            lastSuccessAt: Math.max(before.lastSuccessAt ?? 0, next.lastSuccessAt ?? 0) || null,
            fallback: before.fallback ?? next.fallback,
            incomplete: before.incomplete ?? next.incomplete,
            // 一条取坏了、一条本来就没有：写取坏了的那条。
            ...(before.error && !(before.absent && next.error)
              ? { error: before.error, absent: before.absent }
              : { error: next.error, absent: next.absent }),
          }
        : next,
    )
  }
  return [...found.values()]
}

/** 格头要不要警示：没取到比用了备用来源要紧，用了备用来源比本来就没有、表不全要紧；都没有是 null。 */
export function sourceTrouble(sources: readonly TileSource[]): 'error' | 'fallback' | 'absent' | 'incomplete' | null {
  if (sources.some((source) => source.error && !source.absent)) return 'error'
  if (sources.some((source) => source.fallback !== null)) return 'fallback'
  if (sources.some((source) => source.absent)) return 'absent'
  return sources.some((source) => source.incomplete) ? 'incomplete' : null
}

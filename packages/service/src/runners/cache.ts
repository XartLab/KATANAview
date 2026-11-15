// SPDX-License-Identifier: AGPL-3.0-only
// 结果缓存（#2059）：键是 (扩展, 实体, asOf, 参数)（父规格 #2056 第 4 条）。清单的 cacheKey 说参数里哪几项进键、哪一项是实体、取「最新」的结果能用多久。
// - 给了 asOf 的请求（回放、复盘取某一刻）：那一刻的数不会变，不过期。
// - 没给 asOf（取最新）：从取到的那一刻（availableAt 之后的本机时钟读数）起 ttlMs 内有效。
// - 只缓存成功的；失败不缓存（下一次调用就是重试）。

import type { DatasetTable } from '@katanaview/market/wire'
import type { RunnerEntry } from './manifest.ts'

/** 每个运行器最多留多少条：起步值（待定，#2063，没有实测）；满了丢最久没用的。 */
export const CACHE_MAX_ENTRIES = 256

type Entry = { table: DatasetTable; storedAt: number; ttlMs: number | null }

export type ResultCache = {
  /** 这次请求的键；清单没写 cacheKey 的运行器不缓存，返回 null。 */
  keyOf(packId: string, entry: RunnerEntry, dataset: string, params: Record<string, unknown>): string | null
  get(key: string, now: number): DatasetTable | null
  put(key: string, table: DatasetTable, params: Record<string, unknown>, now: number, ttlMs: number): void
}

export function createResultCache(): ResultCache {
  // Map 保持插入次序：命中时删了重插，头一个就是最久没用的。
  const entries = new Map<string, Entry>()
  return {
    keyOf(packId, entry, dataset, params) {
      const spec = entry.cacheKey
      if (!spec) return null
      const picked: Record<string, unknown> = {}
      for (const name of [...spec.params].sort()) picked[name] = params[name] ?? null
      const entity = spec.entity === undefined ? null : (params[spec.entity] ?? null)
      const asOf = params.asOf ?? null
      return JSON.stringify([packId, entry.id, dataset, entity, asOf, picked])
    },
    get(key, now) {
      const hit = entries.get(key)
      if (!hit) return null
      if (hit.ttlMs !== null && now - hit.storedAt >= hit.ttlMs) {
        entries.delete(key)
        return null
      }
      entries.delete(key)
      entries.set(key, hit)
      return hit.table
    },
    put(key, table, params, now, ttlMs) {
      entries.delete(key)
      entries.set(key, {
        table,
        storedAt: now,
        ttlMs: params.asOf === undefined || params.asOf === null ? ttlMs : null,
      })
      while (entries.size > CACHE_MAX_ENTRIES) entries.delete(entries.keys().next().value as string)
    },
  }
}

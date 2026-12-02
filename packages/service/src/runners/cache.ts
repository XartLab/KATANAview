// SPDX-License-Identifier: AGPL-3.0-only
// 结果缓存（#2059）：键是 (扩展, 实体, asOf, 参数)（父规格 #2056 第 4 条）。清单的 cacheKey 说哪个参数是实体、哪些参数不进键、取「最新」的结果能用多久。
// - 默认全部参数进键；ignore 里列的不进（独立审第 10 条：作者漏列只会少命中，不会返回错结果）。asOf 永远进键。
// - 给了 asOf 的请求（回放、复盘取某一刻）：那一刻的数不会变，不过期；但请求的 asOf 在现在之后（那一刻还没到、数据不可能是定稿）不缓存，免得残表被永久留住。
// - 没给 asOf（取最新）：从取到的那一刻起 ttlMs 内有效。
// - 只缓存成功的；失败不缓存（下一次调用就是重试）。
// - 按字节限（lru-cache 的 maxSize + sizeCalculation，ISC，isaacs/node-lru-cache 11.5.3），不按条数：一张表可以有几万行，条数限不住内存（独立审第 3 条）。

import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { LRUCache } from 'lru-cache'
import type { RunnerEntry } from './manifest.ts'

/** 每个运行器的缓存最多占多少字节（表序列化后的长度）：起步值（待定，#2063，没有实测）；解析后的对象比序列化长度大，实际堆占用要乘一个系数，也等测量。 */
export const CACHE_MAX_BYTES = 64 * 1024 * 1024

type Entry = { table: DatasetTable; storedAt: number; ttlMs: number | null }

export type ResultCache = {
  /** 这次请求的键；清单没写 cacheKey 的运行器不缓存，返回 null。 */
  keyOf(packId: string, entry: RunnerEntry, dataset: string, params: Record<string, unknown>): string | null
  get(key: string, now: number): DatasetTable | null
  put(key: string, table: DatasetTable, params: Record<string, unknown>, now: number, ttlMs: number): void
}

export function createResultCache(maxBytes = CACHE_MAX_BYTES): ResultCache {
  const entries = new LRUCache<string, Entry>({
    maxSize: maxBytes,
    sizeCalculation: (entry) => Math.max(1, JSON.stringify(entry.table).length),
  })
  return {
    keyOf(packId, entry, dataset, params) {
      const spec = entry.cacheKey
      if (!spec) return null
      const picked: Record<string, unknown> = {}
      for (const name of Object.keys(params).sort()) if (!spec.ignore.includes(name)) picked[name] = params[name]
      const entity = spec.entity === undefined ? null : (params[spec.entity] ?? null)
      return JSON.stringify([packId, entry.id, dataset, entity, params.asOf ?? null, picked])
    },
    get(key, now) {
      const hit = entries.get(key)
      if (!hit) return null
      if (hit.ttlMs !== null && now - hit.storedAt >= hit.ttlMs) {
        entries.delete(key)
        return null
      }
      return hit.table
    },
    put(key, table, params, now, ttlMs) {
      const asked = params.asOf
      if (typeof asked === 'number' && asked > now) return
      entries.set(key, { table, storedAt: now, ttlMs: asked === undefined || asked === null ? ttlMs : null })
    },
  }
}

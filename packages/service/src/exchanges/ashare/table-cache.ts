// SPDX-License-Identifier: AGPL-3.0-only
// 按参数缓存一张表（#1801）：看板上几个格子同时取同一张表（资金流向既在综合看盘里又在资金流向页里），一个刷新周期里只问一次上游；
// 同时来的请求共用同一次。做法同 datasets.ts 的全市场快照：失败的不留，下一次照常重取。
// 不把调用方的取消传给上游：几个格子共用一次请求，一个格子关了不能让别的格子跟着失败；上游请求本身有超时（http.ts）。

import { AsyncLocalStorage } from 'node:async_hooks'
import { isBackground } from '../../priority.ts'
import type { DatasetTable } from '@katanaview/market/wire/dataset'

const fresh = new AsyncLocalStorage<true>()

/** 采样只共用在途请求，取回的新表仍供普通查询复用。 */
export const withFreshTable = <T>(run: () => T): T => fresh.run(true, run)

export type TableCache<T = DatasetTable> = (key: string, ttlMs: number, load: () => Promise<T>) => Promise<T>

export function createTableCache<T = DatasetTable>(now: () => number = Date.now): TableCache<T> {
  const entries = new Map<string, { at: number; background: boolean; busy: boolean; table: Promise<T> }>()
  return (key, ttlMs, load) => {
    const at = now()
    const hit = entries.get(key)
    // 还没取回来的不管多久都等它：取一次比 ttl 还久时，不叠着再起一遍。后台起的那次要等前台队列排空（priority.ts），
    // 过了期前台自己再起一次，不跟着等。
    const background = isBackground()
    if (hit?.busy && (background || !hit.background)) return hit.table
    if (hit && !fresh.getStore() && at - hit.at < ttlMs) return hit.table
    const entry = { at, background, busy: true, table: load() }
    entries.set(key, entry)
    entry.table.then(
      () => {
        entry.busy = false
      },
      () => {
        if (entries.get(key) === entry) entries.delete(key)
      },
    )
    return entry.table
  }
}

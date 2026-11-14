// SPDX-License-Identifier: AGPL-3.0-only
// 出处：思路与磁盘形状取自 TraderAlice/OpenAlice master 89f6eed（AGPL-3.0，2026-11-14 读取）的 src/workspaces/schedule/marker-store.ts：
// 调度器自己的「上次触发」记录，只存一个时间戳（不是错过窗口的队列）：到点与否 = 声明的日程 vs 这个记录，所以重启丢了内存里的定时器也不会重复触发，
// 停机期间错过的窗口开服务后最多补一次。跟它不一样的：键只有任务 id（没有工作区）；读写同步（数据量小，没有并发写者）；不存 held（错过策略直接在扫描器里算）。

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type FiredMarkers = {
  get(taskId: string): number | undefined
  set(taskId: string, ts: number): void
  /** 丢掉不在 keep 里的记录（任务删了），免得越攒越多。 */
  prune(keep: ReadonlySet<string>): void
}

export function createFiredMarkers(path?: string): FiredMarkers {
  const records = new Map<string, number>()
  if (path && existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { markers?: Record<string, unknown> }
      for (const [key, value] of Object.entries(parsed.markers ?? {}))
        if (typeof value === 'number' && Number.isFinite(value)) records.set(key, value)
    } catch {
      // 坏了或读不出来：从头记（最坏是补跑一次）
    }
  }
  const flush = () => {
    if (!path) return
    mkdirSync(dirname(path), { recursive: true })
    const markers: Record<string, number> = {}
    for (const [key, value] of records) markers[key] = value
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, markers }, null, 2), 'utf8')
    renameSync(tmp, path)
  }
  return {
    get: (taskId) => records.get(taskId),
    set(taskId, ts) {
      records.set(taskId, ts)
      flush()
    },
    prune(keep) {
      let changed = false
      for (const key of records.keys())
        if (!keep.has(key)) {
          records.delete(key)
          changed = true
        }
      if (changed) flush()
    },
  }
}

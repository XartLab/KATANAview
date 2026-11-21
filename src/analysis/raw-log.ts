// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetField } from '@katanaview/market/wire/dataset'

// 原数的记录（决策记录 0037 第 4 条「增强，不替换」，#660）：取数的平台函数（query、closes、stats、quote）每取到一次，
// 把「哪个函数、什么参数、上游原样给了什么」记在这里，工具的「原数」一栏照它画。一个 surface 一份。
// - 记的是上游原样的值：query 记数据集返回的那张表（百分数没换成小数）和字段说明的原单位，不记给组件用的那份。
// - 函数被中止（参数变了、组件删了、A2UI 建组件时先求值一遍再中止的那次）就删掉它那一条，原数里只剩还在用的。

/** 一次取数：函数、参数、取到的值（还没到是 undefined；取不到是带原因的 Unavailable）。query 另带数据集名与字段说明。 */
export type RawEntry = {
  id: number
  call: string
  args: Readonly<Record<string, unknown>>
  value: unknown
  dataset?: { name: string; fields: readonly DatasetField[] }
}

/** 函数那一侧拿到的把手：取到了就 set，中止了就 close。 */
export type RawHandle = { set(value: unknown): void; close(): void }

/** 取数的函数开一条记录。 */
export type RawRecorder = (
  call: string,
  args: Readonly<Record<string, unknown>>,
  dataset?: RawEntry['dataset'],
) => RawHandle

export type RawLog = {
  record: RawRecorder
  /** 现在的记录，按开的先后；同一个函数、同样参数的只留最新开的那条。没变时返回同一个数组（给 useSyncExternalStore）。 */
  entries(): readonly RawEntry[]
  subscribe(listener: () => void): () => void
}

export function createRawLog(): RawLog {
  const open = new Map<number, RawEntry>()
  const listeners = new Set<() => void>()
  let nextId = 0
  let snapshot: readonly RawEntry[] = []
  const changed = () => {
    const latest = new Map<string, RawEntry>()
    for (const entry of open.values()) latest.set(`${entry.call}:${JSON.stringify(entry.args)}`, entry)
    snapshot = [...latest.values()].sort((a, b) => a.id - b.id)
    for (const listener of listeners) listener()
  }
  return {
    record(call, args, dataset) {
      const id = ++nextId
      open.set(id, { id, call, args, value: undefined, dataset })
      changed()
      return {
        set(value) {
          const entry = open.get(id)
          if (!entry) return
          open.set(id, { ...entry, value })
          changed()
        },
        close() {
          if (open.delete(id)) changed()
        },
      }
    },
    entries: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

// SPDX-License-Identifier: AGPL-3.0-only

// 数据集的取数在面板之间共用（#2168 审查：自选与每个品种详情各取一次五千多行的全市场快照）：同一个键（数据集与来源）
// 上一次请求还在路上、或发出不到 maxAge 毫秒，就拿它的结果，不另发请求。maxAge 由调用方按数据集声明的刷新间隔给。
// 失败的不留：下一个要的人重新取。每个键只留最近的一份。

export type SharedQuery<T> = (key: string, maxAge: number, run: () => Promise<T>) => Promise<T>

export function createSharedQuery<T>(now: () => number = Date.now): SharedQuery<T> {
  const recent = new Map<string, { at: number; done: boolean; promise: Promise<T> }>()
  return (key, maxAge, run) => {
    const hit = recent.get(key)
    if (hit && (!hit.done || now() - hit.at < maxAge)) return hit.promise
    const entry = { at: now(), done: false, promise: run() }
    recent.set(key, entry)
    entry.promise.then(
      () => {
        entry.done = true
      },
      () => {
        if (recent.get(key) === entry) recent.delete(key)
      },
    )
    return entry.promise
  }
}

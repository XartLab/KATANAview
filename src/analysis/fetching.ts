// SPDX-License-Identifier: AGPL-3.0-only

// 「现在在取什么」的登记表（#1234）：query 开始取数时报一声（数据集名、来源连接名），取完就撤；
// 表格的 Loading 读它写 caption「加载 涨停池 · 本机服务」。一个 surface 一张，surface 重建时跟着丢；不改 query 返回值的契约。

export type Fetching = { readonly name: string; readonly source: string | null }

export type FetchRegistry = {
  /** 报一声开始取；返回的函数是「取完了」（重复调用无害）。 */
  begin(entry: Fetching): () => void
  /** 现在在取的，先报的在前。 */
  list(): readonly Fetching[]
  subscribe(listener: () => void): () => void
}

export function createFetchRegistry(): FetchRegistry {
  let entries: readonly Fetching[] = []
  const listeners = new Set<() => void>()
  const change = (next: readonly Fetching[]) => {
    entries = next
    for (const listener of listeners) listener()
  }
  return {
    begin(entry) {
      const item = { ...entry }
      change([...entries, item])
      return () => {
        if (entries.includes(item)) change(entries.filter((other) => other !== item))
      }
    },
    list: () => entries,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

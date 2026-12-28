// SPDX-License-Identifier: AGPL-3.0-only
import type { Text } from '@katanaview/market/wire/message'
import { WireError } from '@katanaview/market/wire/protocol'

// 每个数据集最近一次真取表的结果（#3021）：经 datasetProvider 取的都记一笔（哪个来源、什么时候、成没成、没成的原因），
// 成功的另记表里写的提供方（source.provider）：同一个连接换了上游以后，旧结果不会算到新上游头上。
// 设置 › 数据源的「数据集来源」每行写它。只在这个页面的内存里，刷新页面从空开始；取消的请求（AbortError）不算。

export type DatasetFetch =
  | { source: string; at: number; ok: true; provider: string }
  | { source: string; at: number; ok: false; error: Text }

const last = new Map<string, DatasetFetch>()
const listeners = new Set<() => void>()
let version = 0

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

/** 取表失败时记下的原因：带原因的 WireError 用原因文字（可翻译），别的用错误原文。 */
const failureText = (error: unknown): Text =>
  error instanceof WireError && error.reason
    ? error.reason.text
    : error instanceof Error
      ? error.message
      : String(error)

export function recordDatasetFetch(
  dataset: string,
  source: string,
  at: number,
  result: { provider: string } | { error: unknown },
): void {
  if ('error' in result && isAbort(result.error)) return
  last.set(
    dataset,
    'error' in result
      ? { source, at, ok: false, error: failureText(result.error) }
      : { source, at, ok: true, provider: result.provider },
  )
  version += 1
  for (const listener of listeners) listener()
}

export const lastDatasetFetch = (dataset: string): DatasetFetch | undefined => last.get(dataset)

/** useSyncExternalStore 用：变了版本号加一。 */
export const datasetFetchesVersion = (): number => version

export function subscribeDatasetFetches(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

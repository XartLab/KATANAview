// SPDX-License-Identifier: AGPL-3.0-only
// 同一份东西同时有几个请求要：上游只发一次，大家共用结果（原在 history-cache.ts 里，经济日历的逐天请求也要，抽出来共用）。

type InFlight<T> = { promise: Promise<T>; abort: AbortController; waiters: number }

/** 共用的请求：同一个 key 正在取时，后来的加入等同一个结果，不另发。 */
export type SharedRequests<T> = (
  key: string,
  run: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
) => Promise<T>

/**
 * 同一个 key 同时要，只发一个；上游请求有自己的中止信号，不绑在哪个请求上。
 * 每个请求各自能放弃：放弃只拒绝它自己，全放弃了才真的中止上游（没给 signal 的请求不会放弃）。
 * 上游一结束（成功、失败或被中止）就不再共用，下一次再要会重新发；要缓存结果由调用方在 run 里自己存。
 */
export function createSharedRequests<T>(): SharedRequests<T> {
  const inflight = new Map<string, InFlight<T>>()
  return (key, run, signal) => {
    signal?.throwIfAborted()
    let entry = inflight.get(key)
    if (!entry) {
      const abort = new AbortController()
      const created: InFlight<T> = {
        abort,
        waiters: 0,
        promise: run(abort.signal).finally(() => {
          if (inflight.get(key) === created) inflight.delete(key)
        }),
      }
      created.promise.catch(() => {})
      inflight.set(key, (entry = created))
    }
    const joined = entry
    joined.waiters += 1
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        joined.waiters -= 1
        if (joined.waiters === 0) {
          if (inflight.get(key) === joined) inflight.delete(key)
          joined.abort.abort()
        }
        reject(signal!.reason)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      joined.promise.then(
        (value) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(value)
        },
        (error: unknown) => {
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
  }
}

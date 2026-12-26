// SPDX-License-Identifier: AGPL-3.0-only
// 一路实时订阅的公共部分：订阅流、把消息换成数据项、断线重连后补空档、补的时候新来的先排着、补完按序放出并去重。
// 补什么是调用方的事（成交按编号补、K 线从最后一根起补），这里只管「不重不漏」的次序。
// 补不到（报错）就把排着的放出来，状态报断开、让图表丢掉缓存重取（onReset），不假装连续。

import type { ServedStatusListener } from '@katanaview/market/wire/source'
import type { Channel, StreamHub } from './stream.ts'

export type LiveOptions<T> = {
  hub: StreamHub
  channel: Channel
  /** 交易所代码（流里的 S）。 */
  symbol: string
  /** 一条流消息 → 数据项；认不出的返回 null（丢掉）。 */
  parse(message: Record<string, unknown>, receivedAt: number): T | null
  /** 去重的键：补的和流里的可能是同一条；不给就不去重（K 线：后来的替换先前的）。 */
  keyOf?: (item: T) => string
  /** 重连以后补断开期间的：last 是断开前最后放出去的那一条。 */
  backfill(last: T, signal: AbortSignal): Promise<T[]>
  /** backfill：这几条是补来的，不是刚推来的。 */
  push(items: T[], backfill: boolean): void
  onStatus?: ServedStatusListener
  onReset?: () => void
}

/** 去重集合保留多少个键：断开几分钟的成交也远不到这个数；超了丢最老的（只用来挡「补的」与「流里的」重复）。 */
const SEEN_MAX = 5000

export function subscribeLive<T>(options: LiveOptions<T>): () => void {
  const { keyOf } = options
  const abort = new AbortController()
  let stopped = false
  let last: T | null = null
  let queue: T[] | null = null
  const seen = new Set<string>()

  const emit = (items: T[], backfill = false) => {
    const fresh = keyOf
      ? items.filter((item) => {
          const key = keyOf(item)
          if (seen.has(key)) return false
          seen.add(key)
          if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value as string)
          return true
        })
      : items
    if (fresh.length === 0) return
    last = fresh[fresh.length - 1]
    options.push(fresh, backfill)
  }

  const stop = options.hub.subscribe(options.channel, options.symbol, {
    message(message, receivedAt) {
      if (stopped) return
      const item = options.parse(message, receivedAt)
      if (item === null) return
      if (queue) queue.push(item)
      else emit([item])
    },
    up(reconnected) {
      if (stopped) return
      options.onStatus?.(true)
      if (!reconnected || last === null || queue) return
      queue = []
      options.backfill(last, abort.signal).then(
        (items) => {
          if (stopped) return
          const waiting = queue ?? []
          queue = null
          emit(items, true)
          emit(waiting)
        },
        (error: unknown) => {
          if (stopped) return
          const waiting = queue ?? []
          queue = null
          emit(waiting)
          options.onStatus?.(false, error instanceof Error ? error.message : String(error))
          options.onReset?.()
        },
      )
    },
    down(reason) {
      if (!stopped) options.onStatus?.(false, reason)
    },
  })

  return () => {
    stopped = true
    abort.abort()
    stop()
  }
}

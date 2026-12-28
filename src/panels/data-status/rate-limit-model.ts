// SPDX-License-Identifier: AGPL-3.0-only
import type { RateLimiter } from '../../connections/sources/data-status'
import type { Row } from './data-status-model'

// 「限速排队」的纯逻辑（#3002）：一行对应哪个限频器、单元格是哪一种状态、几个数据集共用这个上游。文案由组件按 Lingui 写，这里只给结构。

/** 这一行的来源与数据集（仓库里的序列按来源 + schema，配置声明的按连接 id + schema / 数据集 id）；仓库里没记来源的是 null。 */
export function rowKey(row: Row): { source: string; dataset: string } | null {
  if (row.kind === 'declared') return { source: row.source, dataset: row.schema }
  return row.status.source === null ? null : { source: row.status.source, dataset: row.status.schema }
}

/** 一个限频器有多「堵」：冷却中最堵（剩得越久越堵），其次按预计等待、排队数。 */
const pressure = (limiter: RateLimiter): number[] => [
  limiter.cooling ? 1 : 0,
  limiter.cooling?.remainingMs ?? 0,
  limiter.etaMs,
  limiter.queued,
]

/**
 * 这一行经哪个限频器取：来源相同、数据集在它的清单里。一行可能对上几个（A 股 K 线先走腾讯、补数走东方财富），取最堵的那个——用户要知道的是「为什么慢」。
 * 都对不上是 null（这个来源没有登记限频器，如模拟行情在进程里合成，不过限频）。
 */
export function limiterFor(row: Row, limiters: readonly RateLimiter[]): RateLimiter | null {
  const key = rowKey(row)
  if (!key) return null
  const matched = limiters.filter((item) => item.source === key.source && item.datasets.includes(key.dataset))
  if (matched.length === 0) return null
  return matched.reduce((worst, item) => {
    const [a, b] = [pressure(item), pressure(worst)]
    const index = a.findIndex((value, at) => value !== b[at])
    return index >= 0 && a[index] > b[index] ? item : worst
  })
}

/** 毫秒写成整秒，向上取整：还没到就不写 0 秒（同服务快照的取整方向）。 */
export const secondsOf = (ms: number): number => Math.ceil(ms / 1000)

/** 单元格是哪一种：空闲、排着队（几条、约几秒）、冷却（还几秒、原因）。 */
export type QueueCell =
  | { kind: 'idle' }
  | { kind: 'queued'; count: number; seconds: number; waited: number }
  | {
      kind: 'cooling'
      seconds: number
      cause: NonNullable<RateLimiter['cooling']>['cause']
      reason: string
      failures: number
    }

export function queueCell(limiter: RateLimiter): QueueCell {
  // 冷却压过排队：冷却期里排着的请求会被直接拒掉，「约几秒」没有意义。
  if (limiter.cooling)
    return {
      kind: 'cooling',
      seconds: secondsOf(limiter.cooling.remainingMs),
      cause: limiter.cooling.cause,
      reason: limiter.cooling.reason,
      failures: limiter.cooling.failures,
    }
  if (limiter.oldestWaitMs !== null && limiter.queued > 0)
    return {
      kind: 'queued',
      count: limiter.queued,
      seconds: secondsOf(limiter.etaMs),
      waited: secondsOf(limiter.oldestWaitMs),
    }
  return { kind: 'idle' }
}

/** 与这一行共用同一个上游额度的别的数据集（不含它自己），按限频器里的顺序。 */
export function sharedWith(row: Row, limiter: RateLimiter): string[] {
  const own = rowKey(row)?.dataset
  return limiter.datasets.filter((dataset) => dataset !== own)
}

/** 令牌条的读数：桶里现在有几个（向下取一位小数，没攒够不写成 1）、装得下几个；不限的口没有条。 */
export function tokenLevel(limiter: RateLimiter): { tokens: number; max: number } | null {
  if (limiter.rpm === null) return null
  return { tokens: Math.floor(limiter.tokens * 10) / 10, max: limiter.burst }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import type { FetchSummary } from '../../analysis/fetching'

// 看板一格整格没数时是哪一种空（#1801，工业文档的终端方言）：从数据层取，不读画出来的字。
// 分析组件的 surface 把取数状况（analysis/fetching.ts 的 summary：在不在取、取完过几个数据集、取到几行、出错原因）交上来，
/** 超时秒数：与 @katana-ui/react 的 loading-gate 的 LOADING_TIMEOUT_MS 同值（10 秒）。KatanaUI 的出口没导出它，待导出后改回引用（KatanaUI 另做）。 */
export const LOADING_TIMEOUT_MS = 10_000

// 这里分成一张看板上唯一的那一种空态要写的原因：在取、超时、返回为空、报错。超时照加载态的 10 秒（@katana-ui/react 的 loading-gate）。

/**
 * none：这一格不经数据集取数（按行情现算、没有 query），或者还没开始取——不盖铭牌；
 * data：取到过行；preparing 是服务第一次取这份数据还没取完；其余五种都是整格没数。
 */
export type TileStatus = 'none' | 'data' | 'fetching' | 'timeout' | 'empty' | 'error' | 'preparing'

export function tileStatus(summary: FetchSummary | null, timedOut: boolean): TileStatus {
  if (!summary || (!summary.fetching && summary.settled === 0)) return 'none'
  if (summary.rows > 0) return 'data'
  // 取完过的按最后一次的结果算：定时重取时不在「返回为空」与「取数中」之间来回换。
  if (summary.preparing) return 'preparing'
  // 一格几个查询：先回来的是空的（没选板块时的成分）、主表头一次还没回来，仍是在取，不说「返回为空」（#3124）。
  const waiting =
    summary.fetching && summary.queries.some((query) => query.lastSuccessAt === null && query.lastErrorAt === null)
  if (summary.settled > 0 && !waiting) return summary.error ? 'error' : 'empty'
  return timedOut ? 'timeout' : 'fetching'
}

/** 跟着取数状况算这一格的状态；第一次取超过 10 秒没回来就是超时（定时器在 effect 里，不在渲染里取时间）。 */
export function useTileStatus(summary: FetchSummary | null): TileStatus {
  const since = summary?.fetching ? summary.since : null
  /** 已经超时的那一次取数的开始时刻；换了一次取数就不算。 */
  const [timedOutSince, setTimedOutSince] = useState<number | null>(null)
  useEffect(() => {
    if (since === null) return
    const timer = setTimeout(() => setTimedOutSince(since), Math.max(0, since + LOADING_TIMEOUT_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [since])
  return tileStatus(summary, since !== null && timedOutSince === since)
}

/** 一格此刻在哪一步：头一次取数、有数、有数且在换、没有数、出错。画什么由它推出来。 */
export type TilePhase = 'loading' | 'shown' | 'refreshing' | 'none' | 'error'

export function tilePhase(status: TileStatus, summary: FetchSummary | null): TilePhase {
  switch (status) {
    case 'fetching':
    case 'preparing':
      return 'loading'
    case 'timeout':
    case 'error':
      return 'error'
    case 'empty':
      return 'none'
    case 'data':
      return summary?.fetching ? 'refreshing' : 'shown'
    case 'none':
      // 不经数据集取数的格子：照画。
      return 'shown'
  }
}

/** 取数这么快就到了的不画灰条。 */
export const SKELETON_DELAY_MS = 150

/** 同一个 on 连着满 ms 毫秒才为真；false、null 不计时，换了值重新计。 */
export function useLasting(on: string | boolean | null, ms: number): boolean {
  const [lasted, setLasted] = useState<string | boolean | null>(null)
  const idle = on === false || on === null
  if (idle && lasted !== null) setLasted(null)
  useEffect(() => {
    if (idle) return
    const timer = setTimeout(() => setLasted(on), ms)
    return () => clearTimeout(timer)
  }, [on, idle, ms])
  return !idle && lasted === on
}

// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useSyncExternalStore } from 'react'
import { sourceFor } from '../../connections/sources'
import type { DataSource } from '../../connections/source-types'
import { createLoader } from '../kit/keyed-loader'
import { SPARK_INTERVAL, SPARK_LIMIT, SPARK_SPAN_MS, shapeSpark, sparkKey, type Spark } from './spark-model'

// 「走势」列取数（#704）：品种所在交易所的数据源（跟价格列同一个，回放开着时就是回放的那一份），经它的 Datafeed 取 15 分钟 K 线。
// 格子挂上来才取（列关着、行被筛掉就不取），全部自选面板共用一份缓存（kit/keyed-loader.ts），同时最多取 4 个；
// 同一根 15 分钟 K 线里不重取，下一根开始时 key 变了再取。取出错变成一个带原因的结果，不抛。

const NO_SOURCE: Spark = { kind: 'none', reason: 'no-source' }
const CONCURRENCY = 4
/** 缓存放多久：过了这一根 K 线 key 就换了，旧的不会再被要，到期从内存里清掉。 */
const TTL = 2 * 15 * 60_000

const sparkLoader = createLoader<Spark>({ concurrency: CONCURRENCY })

async function loadSpark(source: DataSource, ref: string): Promise<Spark> {
  const now = source.now()
  try {
    const bars = await source.feed().getBars({
      symbol: ref,
      interval: SPARK_INTERVAL,
      start: now - SPARK_SPAN_MS,
      end: now,
      limit: SPARK_LIMIT,
      // 缓存是共用的，不跟着某个格子取消
      signal: new AbortController().signal,
    })
    return shapeSpark(bars, now)
  } catch (error) {
    return { kind: 'none', reason: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
}

/** 这一行的走势；null 是还在取。 */
export function useSpark(ref: string, connections: readonly string[]): Spark | null {
  const source = sourceFor(ref, connections)
  // key 里带着「现在是哪一根 15 分钟 K 线」，要读数据源的时钟：自选跟着实时行情每秒重画，跨进下一根时下一次重画就换 key 重取
  // （跟自选表里告警亮不亮读当下时间是同一个做法）。
  const key = source ? sparkKey(source.id, ref, source.now()) : ''
  const subscribe = useMemo(
    () => (listener: () => void) =>
      source ? sparkLoader.subscribe(key, () => loadSpark(source, ref), listener, TTL) : () => {},
    // key 已经包含了数据源、品种与这一根 K 线；source 对象每次取都是同一个，换了 id 才算换
    // oxlint-disable-next-line react/exhaustive-deps
    [key],
  )
  const cached = useSyncExternalStore(subscribe, () => (source ? sparkLoader.peek(key) : NO_SOURCE))
  return source ? (cached ?? null) : NO_SOURCE
}

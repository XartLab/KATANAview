// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext, useId, useLayoutEffect } from 'react'
import type { Stale } from '../format'

// 一组读数取不到的原因（第 98 轮审查，接着 #2863 的 sentenceReasons）：取不到是数据源的事，不是哪个数的事。
// 一排读数（横排 Row）里几个数取自同一张表，每个数下面各写一遍同一条原因，单开「市场状态」整表取不到时就是 9 遍。
// 现在横排是一组：组里的结论句与读数卡数的位置写「—」，原因交给组，组在这一排下面写一次，同一条只写一次。
// 不在组里的（单放的结论句、竖排里的读数）照旧自己写在数下面。
// 停住的说明（决策记录 0037）同理（#2874）：一排数取自同一张停住的表，「停在 12:00 · 原因」在这一排下面写一次，不是每个数下面各一遍。

export type ReasonSink = {
  /** 组里某个件现在的原因（空数组 = 这个件都取得到）。 */
  set(id: string, reasons: readonly string[]): void
  remove(id: string): void
  subscribe(listener: () => void): () => void
  /** 整组的原因：按件挂上的先后，同一条只算一次。没变时返回同一个数组（useSyncExternalStore 靠它判断要不要重画）。 */
  reasons(): readonly string[]
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, i) => item === b[i])

export function createReasonSink(): ReasonSink {
  const entries = new Map<string, readonly string[]>()
  const listeners = new Set<() => void>()
  let snapshot: readonly string[] = []
  const publish = () => {
    const next = [...new Set([...entries.values()].flat())]
    if (same(next, snapshot)) return
    snapshot = next
    for (const listener of listeners) listener()
  }
  return {
    set(id, reasons) {
      const before = entries.get(id)
      if (before && same(before, reasons)) return
      entries.set(id, reasons)
      publish()
    },
    remove(id) {
      if (entries.delete(id)) publish()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    reasons: () => snapshot,
  }
}

export const ReasonGroupContext = createContext<ReasonSink | null>(null)

/**
 * 把这个件取不到的原因交给它所在的一组。返回 true：在组里，原因由组写，件自己只写「—」；false：不在组里，件自己写原因。
 * 用 layout effect 挂：画到屏幕之前组就拿到原因、跟着重画一次，不会先闪一下没有原因的样子。
 */
export function useGroupReasons(reasons: readonly string[]): boolean {
  const sink = useContext(ReasonGroupContext)
  const id = useId()
  const key = JSON.stringify(reasons)
  useLayoutEffect(() => {
    if (!sink) return
    sink.set(id, JSON.parse(key) as string[])
    return () => sink.remove(id)
  }, [sink, id, key])
  return sink !== null
}

/** 一组读数的停住说明：值是 JSON 写的 Stale（同一时刻、同一原因的算同一条）。 */
export const StaleGroupContext = createContext<ReasonSink | null>(null)

/** 把这个件的停住说明交给它所在的一组。返回 true：在组里，说明由组写；false：不在组里，件自己写。 */
export function useGroupStale(stale: Stale | undefined): boolean {
  const sink = useContext(StaleGroupContext)
  const id = useId()
  const key = stale ? JSON.stringify(stale) : ''
  useLayoutEffect(() => {
    if (!sink) return
    sink.set(id, key ? [key] : [])
    return () => sink.remove(id)
  }, [sink, id, key])
  return sink !== null
}

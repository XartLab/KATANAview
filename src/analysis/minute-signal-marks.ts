// SPDX-License-Identifier: AGPL-3.0-only
import type { BuiltinSignal, MinuteSignal } from '@katanaview/market/cn-minute-signals'
import { useSyncExternalStore } from 'react'

// 盘中信号在图上的标记（TSP G03，#2760）：「盘中信号回放」工具把当前选的信号登在这里（按联动组），同组的图表在 1 分钟周期时
// 用自己的 K 线算出全部触发点画成序列标记（panels/chart/MinuteSignalOverlay.tsx）；点回放表的一行时另登「看哪一次」（focus），图把那一次画大并写字。
// 这是视图状态：不存档、不进撤销，跟 focused-trip 一样只在这个窗口里（别的窗口里的同组图不画）。

export type SignalMarks = {
  signal: MinuteSignal
  id: BuiltinSignal
  /** 信号的名字（图上标记的悬停说明用）。 */
  label: string
  /** 画全部触发点（工具上「图上标出」开着）；关着只画点过的那一次。 */
  all: boolean
  /** 回放表上点的那一次：品种与那根柱的开盘时刻。 */
  focus: { symbol: string; time: number } | null
}

const marks = new Map<string, SignalMarks>()
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of listeners) listener()
}

/** 登记（或 null 摘掉，工具关了）联动组 group 的信号；focus 沿用原来的：换了信号、开关「图上标出」都留着看的那一次。 */
export function setSignalMarks(group: string, next: Omit<SignalMarks, 'focus'> | null) {
  if (next === null) {
    if (!marks.delete(group)) return
  } else marks.set(group, { ...next, focus: marks.get(group)?.focus ?? null })
  notify()
}

/** 回放表上点了一次触发：图把这一次画大（组里没登信号时不记）。 */
export function setSignalFocus(group: string, focus: SignalMarks['focus']) {
  const current = marks.get(group)
  if (!current) return
  marks.set(group, { ...current, focus })
  notify()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const signalMarksOf = (group: string | null): SignalMarks | null =>
  group === null ? null : (marks.get(group) ?? null)

export const useSignalMarks = (group: string | null): SignalMarks | null =>
  useSyncExternalStore(subscribe, () => signalMarksOf(group))

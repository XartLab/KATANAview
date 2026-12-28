// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 图上被聚焦的那一笔交易（#578）：交易日志点「在图上看」时 showRange 带着 trip id 来，图在这一笔的进出场之间画淡色矩形、出场处画盈亏标签条
// （画法见 TradeOverlay 与图表包的 setTradeLinks）。按图记（一张图一笔），视图状态不存档。
// 怎么清掉：下一次 showRange 覆盖（不带 trip 的 showRange 就是清掉）、图上按 Esc（ChartBody 的 chart.cancelTool，绘图层没有要取消的东西时）、
// 图换到别的品种（TradeOverlay 发现品种对不上就清）。

export type FocusedTrip = { trip: string; symbol: string; replay?: boolean; reviewKey?: string }
const focused = new Map<string, FocusedTrip>()
const listeners = new Set<() => void>()

/** 设定（或 null 清掉）这张图聚焦的那一笔；没变不通知。 */
export function setFocusedTrip(id: string, next: FocusedTrip | null) {
  const old = focused.get(id)
  if (
    old?.trip === next?.trip &&
    old?.symbol === next?.symbol &&
    old?.replay === next?.replay &&
    old?.reviewKey === next?.reviewKey
  )
    return
  if (next === null) focused.delete(id)
  else focused.set(id, next)
  for (const listener of listeners) listener()
}

/** 清掉；原来有聚焦的是 true（Esc 据此知道这一下按键用掉了）。 */
export function clearFocusedTrip(id: string, expected?: FocusedTrip): boolean {
  // 前一次选择的清理可能晚于下一次成交定位，只清掉触发这次清理的旧焦点。
  if (expected && focused.get(id) !== expected) return false
  const had = focused.has(id)
  setFocusedTrip(id, null)
  return had
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const useFocusedTrip = (id: string): FocusedTrip | null =>
  useSyncExternalStore(subscribe, () => focused.get(id) ?? null)

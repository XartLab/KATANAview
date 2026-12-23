// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useSyncExternalStore } from 'react'
import { liveCharts } from './live-charts'

/**
 * 这张图现在看不看得到最早的那根柱（可见范围的左端在第 0 根上或更左）：到头的说明（history-edge.ts）只在看着最早那段时出，
 * 翻回最近的行情就收起，不一直压在右上角的 K 线上。active 为假时不订阅、回 false。
 */
export function useSeesFirstBar(id: string, active: boolean): boolean {
  const subscribe = useCallback(
    (listener: () => void) => (active ? (liveCharts.get(id)?.subscribeVisibleRange(listener) ?? noop) : noop),
    [id, active],
  )
  // 可见范围的 from 是左端的逻辑序号（可以是小数、负数）：不到 1 就是第 0 根已经露出来了。
  const sees = () => active && (liveCharts.get(id)?.visibleLogicalRange()?.from ?? Infinity) < 1
  return useSyncExternalStore(subscribe, sees, () => false)
}

const noop = () => {}

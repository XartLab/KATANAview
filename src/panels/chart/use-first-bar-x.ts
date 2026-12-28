// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useSyncExternalStore } from 'react'
import { liveCharts } from './live-charts'

/**
 * 这张图最早那根柱现在在绘图区的横坐标（像素，从绘图区左边起）；看不到它（可见范围的左端在第 0 根右边）是 null。
 * 到头的说明（history-edge.ts）只在看着最早那段时出，并按它左边空出来多宽决定放在哪。active 为假时不订阅、回 null。
 * 取整到 8 像素：拖动时每帧都在变，变不到 8 像素不重画状态牌。
 */
export function useFirstBarX(id: string, active: boolean): number | null {
  const subscribe = useCallback(
    (listener: () => void) => (active ? (liveCharts.get(id)?.subscribeVisibleRange(listener) ?? noop) : noop),
    [id, active],
  )
  const read = () => {
    const chart = active ? liveCharts.get(id) : undefined
    // 可见范围的 from 是左端的逻辑序号（可以是小数、负数）：不到 1 就是第 0 根已经露出来了。
    if (!chart || (chart.visibleLogicalRange()?.from ?? Infinity) >= 1) return null
    return Math.floor(chart.logicalToCoordinate(0) / 8) * 8
  }
  return useSyncExternalStore(subscribe, read, () => null)
}

const noop = () => {}

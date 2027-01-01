// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { scheduleInterval, uiNow } from '../time/ui-clock'

/**
 * 每隔 intervalMs 读一次「现在」：「3 秒前」这种读数每秒走一格，只让用它的那个小件重画，不牵动整格（#2720 的徽标、原数视图的取数状况）。
 * clock 给数据源的时钟（测试车道拨过的时间也走它），不给则默认走统一界面时钟（src/time/ui-clock.ts）。
 */
export function useNow(intervalMs: number, clock: () => number = uiNow): number {
  const [now, setNow] = useState(clock)
  useEffect(() => scheduleInterval(() => setNow(clock()), intervalMs), [intervalMs, clock])
  return now
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { MainlineDayStatus } from '@katanaview/market/cn-mainline'

// 主线排行件（MainlineView.tsx）的纯计算：展开的行看哪一天。

/**
 * 展开的行看哪一天：点过热力条的那天（picked）还在当前窗口里、而且这个题材那天在榜，就用它；
 * 否则（换了窗口、往日回放换了日子）退回当前窗口里这个题材最后一次在榜的那天；窗口里一天都不在榜是 null。
 * ranks 跟 days 对齐（mainlineRanking 的输出），不在榜是 null。
 */
export function shownDay(
  picked: string | undefined,
  ranks: readonly (number | null)[],
  days: readonly MainlineDayStatus[],
): string | null {
  if (picked !== undefined) {
    const at = days.findIndex((day) => day.date === picked)
    if (at >= 0 && ranks[at] !== null && ranks[at] !== undefined) return picked
  }
  for (let i = ranks.length - 1; i >= 0; i--)
    if (ranks[i] !== null && ranks[i] !== undefined) return days[i]?.date ?? null
  return null
}

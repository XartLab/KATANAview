// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock } from '@katanaview/market/rules'
import type { ChatSessionSummary } from '../../connections/agent/chat-backend'

// 会话历史按日期分组（#3022，TSP H06）：按北京时间的日期（A 股的日子），最后更新的在前；
// 标出今天、昨天，非交易日（周末与沪深休市日，交易日历是市场包的 cn 日历）标「休市」。
// TSP 的会话抽屉（frontend/src/custom/assistant/ui/AssistantDrawer.tsx，MIT，d552e7f）不分组，只按创建时间倒序一条条列。

export const CN_TIME_ZONE = 'Asia/Shanghai'

export type SessionGroup = {
  /** 'YYYY-MM-DD'（北京时间）。 */
  date: string
  /** 0 是周日。 */
  weekday: number
  relation: 'today' | 'yesterday' | null
  /** 这一天沪深开市吗。 */
  tradingDay: boolean
  /** 不是今年的写上年份。 */
  sameYear: boolean
  rows: ChatSessionSummary[]
}

const DAY = 86_400_000

/** rows 按最后更新排好（后端给的就是）；这里再排一次，不信顺序。 */
export function groupSessions(rows: readonly ChatSessionSummary[], now: number): SessionGroup[] {
  const today = localClock(now, CN_TIME_ZONE).date
  const yesterday = localClock(now - DAY, CN_TIME_ZONE).date
  const groups: SessionGroup[] = []
  for (const row of [...rows].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const { date, weekday } = localClock(row.updatedAt, CN_TIME_ZONE)
    let group = groups.at(-1)
    if (group?.date !== date) {
      group = {
        date,
        weekday,
        relation: date === today ? 'today' : date === yesterday ? 'yesterday' : null,
        tradingDay: isTradingDay(date, 'cn'),
        sameYear: date.slice(0, 4) === today.slice(0, 4),
        rows: [],
      }
      groups.push(group)
    }
    group.rows.push(row)
  }
  return groups
}

/** 一行的时刻（北京时间 HH:MM）。 */
export const clockOf = (time: number): string => localClock(time, CN_TIME_ZONE).clock

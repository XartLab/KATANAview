// SPDX-License-Identifier: AGPL-3.0-only

// A 股日历件（AshareCalendarView.tsx）的纯计算：一天先列几件、点「再显示」一次加几件，周视图一格列几件。
// 事件本身的归一、分组、PIT 在市场包 cn-calendar.ts。

/**
 * 列表里一天先列几件、点一次「再显示」加几件。依据：推导——看板一格约 12 行（board.ts 的格子 11 行 × 约 33px 一行），先列 40 件是三屏多，
 * 自选与大比例解禁都排在前面，够看到要紧的；财报季一天上千条预约披露（2026-12-06 实测 10-23 起 7 天 4707 条），一次加 200 件不至于一下画几千行。
 */
export const DAY_ROWS = { first: 40, more: 200 } as const

/** 周视图一格（一天）列几件，其余写「另有 N 件」。依据：推导——周视图一格约 12 行高，一件一行，留一行给「另有 N 件」。 */
export const WEEK_CHIPS = 11

/** 一天 total 件、点了 clicks 次「再显示」后列几件。 */
export const calendarShown = (total: number, clicks: number): number =>
  Math.min(total, DAY_ROWS.first + Math.max(0, clicks) * DAY_ROWS.more)

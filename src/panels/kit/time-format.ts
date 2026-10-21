// SPDX-License-Identifier: AGPL-3.0-only
// 面板（成交带、统计面板……）共用的时间写法。

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

/** 本地时间 HH:MM:SS，可带毫秒（照 ATAS 的「显示毫秒」）。 */
export function formatTime(time: number, milliseconds = false): string {
  const date = new Date(time)
  const seconds = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return milliseconds ? `${seconds}.${pad(date.getMilliseconds(), 3)}` : seconds
}

/** 统计面板指着某一格时的时刻（本地）：10月8日 08:00（照 OpenMarket 的 Jan 5, 08:00）。 */
export function formatDayMinute(time: number): string {
  const date = new Date(time)
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

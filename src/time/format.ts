// SPDX-License-Identifier: AGPL-3.0-only
import { zoneOffsetMs, zonedParts } from '@katanaview/chart'
import { displayZone } from './current'
import { uiNow } from './ui-clock'
import { intlLocale } from '../i18n/intl-locale'
import { localZoneName, type DisplayZone } from './zone-core'

// 唯一的时间格式化入口：面板、对话框、日志、台账表格、导出文件里把毫秒时间戳写成人看的字，一律经这里，按全局显示时区
// （zone 省略时取 displayZone()）；图表自己的时区（chartZone）由调用方传 zone。不许再有面板自己用 Date 的 getHours /
// toISOString 之类按 UTC 或本地各写一份（决策记录 0023；scripts/ 里没有这条的自动检查，评审时看）。
// 给 Agent 读回的状态不用这些字：保持毫秒时间戳，另带时区名（agentTime）。

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

/** HH:MM:SS，可带毫秒（照 ATAS 的「显示毫秒」）：成交带、日志、热力图的时间轴。 */
export function formatTime(time: number, milliseconds = false, zone: DisplayZone = displayZone()): string {
  const p = zonedParts(time, zone)
  const seconds = `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
  return milliseconds ? `${seconds}.${pad(p.millisecond, 3)}` : seconds
}

/** HH:MM。 */
export function formatHourMinute(time: number, zone: DisplayZone = displayZone()): string {
  const p = zonedParts(time, zone)
  return `${pad(p.hour)}:${pad(p.minute)}`
}

/** 统计面板指着某一格时的时刻：中文 10月8日 08:00、英文 Oct 8 08:00（照 OpenMarket 的 Jan 5, 08:00）。月日用 Intl 按界面语言写，不手拼。 */
export function formatDayMinute(time: number, zone: DisplayZone = displayZone()): string {
  const p = zonedParts(time, zone)
  const day = new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(
    Date.UTC(2000, p.month, p.day),
  )
  // 英文写成 Oct 8, 08:00；中文等别的语言照常用空格。
  const sep = intlLocale().startsWith('en') ? ', ' : ' '
  return `${day}${sep}${pad(p.hour)}:${pad(p.minute)}`
}

/** MM-DD HH:MM：窄列里的时刻（所有价格的区间、最近的记录）。 */
export function formatMonthDayMinute(time: number, zone: DisplayZone = displayZone()): string {
  const p = zonedParts(time, zone)
  return `${pad(p.month + 1)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`
}

/** YYYY-MM-DD。 */
export function formatDate(time: number, zone: DisplayZone = displayZone()): string {
  const p = zonedParts(time, zone)
  return `${pad(p.year, 4)}-${pad(p.month + 1)}-${pad(p.day)}`
}

/** YYYY-MM-DD HH:MM:SS：表格里的完整时刻、回放的起点与读数。 */
export function formatDateTime(time: number, zone: DisplayZone = displayZone()): string {
  return `${formatDate(time, zone)} ${formatTime(time, false, zone)}`
}

/** 两个时刻在这个时区里是不是同一天。 */
export function sameDay(a: number, b: number, zone: DisplayZone = displayZone()): boolean {
  const [x, y] = [zonedParts(a, zone), zonedParts(b, zone)]
  return x.year === y.year && x.month === y.month && x.day === y.day
}

/**
 * ISO 8601，带偏移：UTC 写 Z，其余写那一刻的偏移（夏令时、半点偏移都按那一刻算；伦敦冬天写 +00:00）。导出的 CSV 用。
 * milliseconds：带不带毫秒（非时间柱几根可以同一秒开，整份文件统一）。
 */
/** 当天（按显示时区）只写时分秒，隔天的带日期：旧时间不能看着像刚刚。 */
export function formatTimeOrDateTime(time: number, now = uiNow(), zone: DisplayZone = displayZone()): string {
  return formatDate(time, zone) === formatDate(now, zone) ? formatTime(time, false, zone) : formatDateTime(time, zone)
}

export function formatIso(time: number, zone: DisplayZone = displayZone(), milliseconds = false): string {
  const wall = `${formatDate(time, zone)}T${formatTime(time, milliseconds, zone)}`
  const offset = zoneOffsetMs(time, zone)
  if (zone === 'utc') return `${wall}Z`
  const minutes = Math.round(Math.abs(offset) / 60_000)
  return `${wall}${offset < 0 ? '-' : '+'}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

/** 文件名里的时刻戳：YYYYMMDD-HHMM。 */
export function formatFileStamp(time: number, zone: DisplayZone = displayZone()): string {
  const p = zonedParts(time, zone)
  return `${pad(p.year, 4)}${pad(p.month + 1)}${pad(p.day)}-${pad(p.hour)}${pad(p.minute)}`
}

/**
 * 给 Agent 读回的时刻：毫秒时间戳（不丢信息、不依赖时区）加上界面此刻显示它用的时区名（'local' 换成这台电脑的 IANA 名，
 * Agent 才知道界面上写的是哪个钟）。
 */
export function agentTime(time: number, zone: DisplayZone = displayZone()): { time: number; zone: string } {
  return { time, zone: zone === 'local' ? localZoneName() : zone }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatDate, formatTime } from '../../time/format'
import { zoneOffsetLabel, type DisplayZone } from '../../time/zone'

// 「问 Agent」摘要文字（#786）的共用小件：三处摘要（图表、交易表、日志）写时间、写没有的东西用同一套说法。
// 摘要是用户看得见、能改的普通文字：数用原值，带单位与数据时点，取不到的写「无」，不编。文字跟界面语言走（在函数里取，不在模块顶层）。

/** 取不到的东西这么写。 */
export const none = (): string => t`无`

/** 值是 undefined / null / 空串时写「无」。 */
export const orNone = (value: string | null | undefined): string => (value == null || value === '' ? none() : value)

/** 带单位的数：单位取不到时明说「单位无」，不猜。 */
export function withUnit(value: string, unit: string | null | undefined): string {
  return unit ? `${value} ${unit}` : t`${value}（单位无）`
}

/** 时间后面跟时区：2026-10-24 09:45（UTC+8）。 */
export function inZone(text: string, tag: string): string {
  return t`${text}（${tag}）`
}

/** 时区写法：UTC+8（跟显示时区走；偏移按这一刻算，夏令时也对）。 */
export const zoneTag = (zone: DisplayZone, at: number): string => zoneOffsetLabel(zone, at)

/** 2026-10-24 09:47:12，precision 控制写到哪一位。 */
export function clock(
  time: number,
  zone: DisplayZone,
  precision: 'minute' | 'second' | 'millisecond' = 'minute',
): string {
  const full = formatTime(time, precision === 'millisecond', zone)
  return `${formatDate(time, zone)} ${precision === 'minute' ? full.slice(0, 5) : full}`
}

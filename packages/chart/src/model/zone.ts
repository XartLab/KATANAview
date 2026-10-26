// SPDX-License-Identifier: AGPL-3.0-only
// 时区换算：时刻（毫秒时间戳，UTC）⇄ 某个时区里的年月日时分秒。
// 不手写偏移表：IANA 时区名交给浏览器的 Intl（夏令时、历史规则都是它的），这里只做缓存和「墙上时间 → 时刻」的歧义处理。
// 照 TradingView Charting Library 的 Time and sessions（2026-10-17 读自 issue #193 的转述；原页待核对）：数据源只给 UTC 时间戳，
// 换成显示时区由库做，调用方不自己按时区去加减小时。

/** 'local' 是浏览器的本地时区，'utc' 是 UTC，其余是 IANA 时区名（Asia/Shanghai、America/New_York）。 */
export type TimeZoneMode = 'local' | 'utc' | (string & {})

export type ZonedParts = {
  year: number
  /** 0–11，跟 Date 一样。 */
  month: number
  day: number
  hour: number
  minute: number
  second: number
  millisecond: number
  /** 0 = 周日。 */
  weekday: number
}

const MINUTE = 60_000
/** 偏移按 15 分钟一格缓存：现行的时区偏移和切换时刻都落在 15 分钟的整数倍上（早于 1900 年前后的本地平均时不是，那段不求准）。 */
const BUCKET = 15 * MINUTE
const MAX_CACHED = 20_000

const formatters = new Map<string, Intl.DateTimeFormat | null>()
const offsets = new Map<string, Map<number, number>>()

function formatterFor(zone: string): Intl.DateTimeFormat | null {
  let formatter = formatters.get(zone)
  if (formatter === undefined) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      })
    } catch {
      formatter = null
    }
    formatters.set(zone, formatter)
  }
  return formatter
}

/** 这个名字浏览器认不认（'local'、'utc' 也算）。 */
export function isValidTimeZone(zone: string): boolean {
  return zone === 'local' || zone === 'utc' || formatterFor(zone) !== null
}

function ianaOffset(time: number, zone: string): number {
  const formatter = formatterFor(zone)
  // 不认的名字当 UTC 画，不抛：设置被改坏时图表还能打开（选项校验在设置那一层）。
  if (!formatter) return 0
  let cache = offsets.get(zone)
  if (!cache) offsets.set(zone, (cache = new Map()))
  const bucket = Math.floor(time / BUCKET)
  const known = cache.get(bucket)
  if (known !== undefined) return known
  const start = bucket * BUCKET
  const value: Record<string, number> = {}
  // 传 Date 不传数：测试的假计时器会把 Intl.DateTimeFormat 换成带假时钟的包装，它的 formatToParts 把数 0 当成「没传」、取假时钟的现在
  // （格式器按时区缓存，假计时器下建的那个会留到还原之后）。Date 对象不受影响。
  for (const part of formatter.formatToParts(new Date(start)))
    if (part.type !== 'literal') value[part.type] = Number(part.value)
  const wall = Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute, value.second)
  const offset = wall - start
  if (cache.size >= MAX_CACHED) cache.clear()
  cache.set(bucket, offset)
  return offset
}

/** 这一刻这个时区比 UTC 快多少毫秒（东八区是 +8 小时）。 */
export function zoneOffsetMs(time: number, zone: TimeZoneMode): number {
  if (zone === 'utc') return 0
  if (zone === 'local') return -new Date(time).getTimezoneOffset() * MINUTE
  return ianaOffset(time, zone)
}

/** 这一刻在这个时区里是几年几月几日几点几分几秒。 */
export function zonedParts(time: number, zone: TimeZoneMode): ZonedParts {
  const date = new Date(time + zoneOffsetMs(time, zone))
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    millisecond: date.getUTCMilliseconds(),
    weekday: date.getUTCDay(),
  }
}

export type WallClock = {
  year: number
  /** 0–11。 */
  month: number
  day: number
  hour?: number
  minute?: number
  second?: number
  millisecond?: number
}

/**
 * 某个时区里的墙上时间对应哪一刻（输入框按显示时区解释用）。夏令时的两种歧义照 Temporal 的 compatible：
 * 秋天回拨时同一个钟点出现两次，取第一次；春天拨快时被跳过的钟点（纽约 2026-03-08 02:30）顺延到拨快之后（03:30）。
 */
export function zonedWallToTime(wall: WallClock, zone: TimeZoneMode): number {
  const asUtc = Date.UTC(
    wall.year,
    wall.month,
    wall.day,
    wall.hour ?? 0,
    wall.minute ?? 0,
    wall.second ?? 0,
    wall.millisecond ?? 0,
  )
  if (zone === 'utc') return asUtc
  const before = zoneOffsetMs(asUtc - 86_400_000, zone)
  const after = zoneOffsetMs(asUtc + 86_400_000, zone)
  if (before === after) return asUtc - before
  // 前后一天的偏移不同：这一天里有切换。两个候选里，换回去墙上时间对得上的才算数。
  const candidates = [asUtc - before, asUtc - after].filter((time) => zoneOffsetMs(time, zone) === asUtc - time)
  if (candidates.length === 0) return asUtc - before
  return Math.min(...candidates)
}

/** 偏移的写法：UTC、UTC+8、UTC+5:30、UTC-4。 */
export function formatUtcOffset(offsetMs: number): string {
  if (offsetMs === 0) return 'UTC'
  const minutes = Math.round(Math.abs(offsetMs) / MINUTE)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return `UTC${offsetMs < 0 ? '-' : '+'}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}

// SPDX-License-Identifier: AGPL-3.0-only
// 时间轴刻度照 TradingView：每根 K 线按它跨过的时间边界打分（年 > 月 > 日 > 整点 > 分钟 > 秒），
// 从分高的开始放，离已放的太近就跳过，所以缩小时只剩月、年。挑选见 TimeMarks。

import { DEFAULT_TIME_FORMAT, type DateFormat, type HourFormat, type TimeFormat } from './types'

export type TimeZoneMode = 'local' | 'utc'

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }

function parts(time: number, zone: TimeZoneMode): Parts {
  const date = new Date(time)
  return zone === 'utc'
    ? {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth(),
        day: date.getUTCDate(),
        hour: date.getUTCHours(),
        minute: date.getUTCMinutes(),
        second: date.getUTCSeconds(),
        weekday: date.getUTCDay(),
      }
    : {
        year: date.getFullYear(),
        month: date.getMonth(),
        day: date.getDate(),
        hour: date.getHours(),
        minute: date.getMinutes(),
        second: date.getSeconds(),
        weekday: date.getDay(),
      }
}

const enum Weight {
  Second = 10,
  Minute = 20,
  Minute5 = 22,
  Minute15 = 24,
  Minute30 = 26,
  Hour = 30,
  Hour3 = 32,
  Hour6 = 34,
  Hour12 = 36,
  Day = 50,
  Month = 60,
  Year = 70,
}

/** 当前这根相对上一根跨过的最高时间边界。 */
export function timeWeight(previous: number | null, time: number, zone: TimeZoneMode): number {
  const now = parts(time, zone)
  // 不知道上一根时，拿「前一毫秒」比：整点开盘的算整点，零点开盘的算跨日。
  const before = parts(previous ?? time - 1, zone)
  if (now.year !== before.year) return Weight.Year
  if (now.month !== before.month) return Weight.Month
  if (now.day !== before.day) return Weight.Day
  if (now.hour !== before.hour) {
    if (now.hour % 12 === 0) return Weight.Hour12
    if (now.hour % 6 === 0) return Weight.Hour6
    if (now.hour % 3 === 0) return Weight.Hour3
    return Weight.Hour
  }
  if (now.minute !== before.minute) {
    if (now.minute % 30 === 0) return Weight.Minute30
    if (now.minute % 15 === 0) return Weight.Minute15
    if (now.minute % 5 === 0) return Weight.Minute5
    return Weight.Minute
  }
  return Weight.Second
}

const pad = (value: number) => String(value).padStart(2, '0')

/**
 * 时刻的写法：24 小时是 14:30（带秒 14:30:05）；12 小时是 2:30 PM（带秒 2:30:05 PM），0 点写 12:xx AM、中午写 12:xx PM。
 * 12 小时制的写法照 TradingView 的 Time hours format（AM / PM 写在后面，小时不补零）。
 */
export function formatTimeOfDay(hour: number, minute: number, second: number | null, hours: HourFormat): string {
  const tail = second === null ? '' : `:${pad(second)}`
  if (hours === '24') return `${pad(hour)}:${pad(minute)}${tail}`
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad(minute)}${tail} ${hour < 12 ? 'AM' : 'PM'}`
}

function label(weight: number, time: number, zone: TimeZoneMode, hours: HourFormat): string {
  const p = parts(time, zone)
  if (weight >= Weight.Year) return String(p.year)
  if (weight >= Weight.Month) return `${p.month + 1}月`
  if (weight >= Weight.Day) return `${p.day}日`
  return formatTimeOfDay(p.hour, p.minute, weight >= Weight.Minute ? null : p.second, hours)
}

export type TimeTick = { index: number; time: number; label: string }

/**
 * 时间轴刻度挑选，照 TradingView / lightweight-charts 的 TickMarks：每根 K 线的级别只在数据变时算一次（末尾新增只补算新的）；
 * 挑刻度对整段数据做，只跟「至少隔几根」有关：按级别从高到低、同级从左到右，离已挑的不到 distance 根就跳过。
 * 平移只是从挑好的里取可见的那段，不会因为左右边进出 K 线而换刻度；缩放到「隔几根」变了才重挑。
 */
export class TimeMarks {
  private times: number[] = []
  private zone: TimeZoneMode = 'local'
  private hours: HourFormat = '24'
  private weights = new Uint8Array(0)
  private picked: { distance: number; indices: Int32Array } | null = null

  /** hours：时刻刻度写 24 小时还是 12 小时（只改标签，刻度的挑选不受影响）。 */
  sync(bars: readonly { time: number }[], zone: TimeZoneMode, hours: HourFormat = '24') {
    this.hours = hours
    const known = this.times.length
    const appended =
      zone === this.zone &&
      known > 0 &&
      bars.length >= known &&
      bars[0].time === this.times[0] &&
      bars[known - 1].time === this.times[known - 1]
    if (appended && bars.length === known) return
    const from = appended ? known : 0
    if (!appended) {
      this.times = []
      this.zone = zone
    }
    const weights = new Uint8Array(bars.length)
    if (appended) weights.set(this.weights)
    for (let index = from; index < bars.length; index++) {
      weights[index] = timeWeight(index > 0 ? bars[index - 1].time : null, bars[index].time, zone)
      this.times.push(bars[index].time)
    }
    this.weights = weights
    this.picked = null
  }

  /** 第 from 到 to 根里的刻度；distance：两个刻度至少隔几根。 */
  ticks(from: number, to: number, distance: number): TimeTick[] {
    const indices = this.pick(Math.max(1, Math.ceil(distance)))
    const out: TimeTick[] = []
    for (let k = lowerBound(indices, from); k < indices.length && indices[k] <= to; k++) {
      const index = indices[k]
      out.push({
        index,
        time: this.times[index],
        label: label(this.weights[index], this.times[index], this.zone, this.hours),
      })
    }
    return out
  }

  private pick(distance: number): Int32Array {
    if (this.picked?.distance === distance) return this.picked.indices
    const count = this.weights.length
    const levels = [...new Set(this.weights)].sort((a, b) => b - a)
    const taken = new Uint8Array(count)
    const free = (index: number) => {
      for (let k = Math.max(0, index - distance + 1); k < Math.min(count, index + distance); k++)
        if (taken[k]) return false
      return true
    }
    for (const level of levels)
      for (let index = 0; index < count; index++) if (this.weights[index] === level && free(index)) taken[index] = 1
    const indices: number[] = []
    for (let index = 0; index < count; index++) if (taken[index]) indices.push(index)
    this.picked = { distance, indices: Int32Array.from(indices) }
    return this.picked.indices
  }
}

function lowerBound(sorted: Int32Array, value: number) {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (sorted[middle] < value) low = middle + 1
    else high = middle
  }
  return low
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 一根柱的时间拆成两截：日期（星期 + 日期）和时刻（时:分，或带秒）；日线及以上没有时刻。 */
export type BarTimeParts = { date: string; clock: string | null }

/**
 * 日期按选的格式写（不带星期；星期由十字线与数据窗口写在日期前面，照 TradingView，#294 主会话 2026-10-15 实测）。各格式的样子见 DateFormat。出处：#294 的实测评论（TradingView 日期格式下拉，2026-10-15 读取）。
 * 取舍（TradingView 没实测的写法，待核对）：数字格式月日补零；带月份名的格式（9月）月、日都不补零；两位年补零（'05）；
 * 季度、只有月份的格式不写几号，日内图和日线的十字线也照写，时刻不受影响。
 */
export function formatDate(year: number, month: number, day: number, format: DateFormat): string {
  const yyyy = String(year)
  const yy = pad(year % 100)
  const mm = pad(month + 1)
  const dd = pad(day)
  const mon = `${month + 1}月`
  const quarter = `Q${Math.floor(month / 3) + 1}`
  switch (format) {
    case 'q-yy':
      return `${quarter} '${yy}`
    case 'q-yyyy':
      return `${quarter} ${yyyy}`
    case 'd-mon-yy':
      return `${day} ${mon} '${yy}`
    case 'mon-yy':
      return `${mon} '${yy}`
    case 'mon-d-yyyy':
      return `${mon} ${day}, ${yyyy}`
    case 'mon-yyyy':
      return `${mon} ${yyyy}`
    case 'mon-d':
      return `${mon} ${day}`
    case 'd-mon':
      return `${day} ${mon}`
    case 'yy-mm-dd':
      return `${yy}-${mm}-${dd}`
    case 'yy/mm/dd':
      return `${yy}/${mm}/${dd}`
    case 'yyyy/mm/dd':
      return `${yyyy}/${mm}/${dd}`
    case 'dd-mm-yyyy':
      return `${dd}-${mm}-${yyyy}`
    case 'dd-mm-yy':
      return `${dd}-${mm}-${yy}`
    case 'dd/mm/yy':
      return `${dd}/${mm}/${yy}`
    case 'dd/mm/yyyy':
      return `${dd}/${mm}/${yyyy}`
    case 'mm/dd/yy':
      return `${mm}/${dd}/${yy}`
    case 'mm/dd/yyyy':
      return `${mm}/${dd}/${yyyy}`
    case 'yyyy-mm-dd':
    default:
      return `${yyyy}-${mm}-${dd}`
  }
}

function crosshairTimeParts(
  time: number,
  zone: TimeZoneMode,
  daily: boolean,
  seconds: boolean,
  format: TimeFormat,
): BarTimeParts {
  const p = parts(time, zone)
  const day = formatDate(p.year, p.month, p.day, format.dateFormat)
  const date = format.weekday ? `${WEEKDAYS[p.weekday]} ${day}` : day
  if (daily) return { date, clock: null }
  return { date, clock: formatTimeOfDay(p.hour, p.minute, seconds ? p.second : null, format.hours) }
}

const joinParts = ({ date, clock }: BarTimeParts) => (clock === null ? date : `${date} ${clock}`)

/** 十字线下的完整时间；daily = 日线及以上只写日期。format 省略时用默认写法（周四 2026-10-15 14:30）。 */
export function formatCrosshairTime(
  time: number,
  zone: TimeZoneMode,
  daily: boolean,
  seconds = false,
  format: TimeFormat = DEFAULT_TIME_FORMAT,
): string {
  return joinParts(crosshairTimeParts(time, zone, daily, seconds, format))
}

/**
 * 一根 K 线的时间拆成日期和时刻，规则跟十字线下面的时间标签一样：周期到日线及以上只有日期；没有固定周期（非时间柱，
 * 一根可能只有几秒）或周期不到一分钟时时刻带秒。宿主在图以外的地方（数据窗口）把日期和时刻分行写同一根柱的时间用它，
 * 免得两处的规则各写一份。
 */
export function barTimeParts(
  time: number,
  options: { timeZone: TimeZoneMode; intervalMs: number | null; timeFormat?: TimeFormat },
): BarTimeParts {
  const { timeZone, intervalMs } = options
  return crosshairTimeParts(
    time,
    timeZone,
    intervalMs !== null && intervalMs >= 86_400_000,
    intervalMs === null || intervalMs < 60_000,
    options.timeFormat ?? DEFAULT_TIME_FORMAT,
  )
}

/** 一根 K 线的时间写成一行，就是 barTimeParts 的两截接起来，跟十字线下面的时间标签一字不差。 */
export function formatBarTime(
  time: number,
  options: { timeZone: TimeZoneMode; intervalMs: number | null; timeFormat?: TimeFormat },
): string {
  return joinParts(barTimeParts(time, options))
}

/** 时刻（时:分:秒），集群统计的 Time 行用（照 ATAS 的 HH:mm:ss）。 */
export function formatClock(time: number, zone: TimeZoneMode): string {
  const p = parts(time, zone)
  return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
}

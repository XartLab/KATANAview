// SPDX-License-Identifier: AGPL-3.0-only
// 时间轴刻度照 TradingView：每根 K 线按它跨过的时间边界打分（年 > 月 > 日 > 整点 > 分钟 > 秒），
// 从分高的开始放，离已放的太近就跳过，所以缩小时只剩月、年。挑选见 TimeMarks。

import { DEFAULT_LOCALE, DEFAULT_TIME_FORMAT, type DateFormat, type HourFormat, type TimeFormat } from './types'
import { isDayBars } from './session'
import { zonedParts, zoneOffsetMs, type TimeZoneMode } from './zone'

export type { TimeZoneMode }

const parts = zonedParts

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

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** 墙上时间（时刻加上时区偏移，当 UTC 数用）：同一天、同一小时这类比较用整数除法，不必每根都拆成年月日时分秒。 */
const wallTime = (time: number, zone: TimeZoneMode) => time + zoneOffsetMs(time, zone)

/** 两个墙上时间之间跨过的最高时间边界；跟逐项比年月日时分的结果一致，只在跨日时才拆年月日。 */
function weightBetween(before: number, now: number): number {
  if (Math.floor(now / DAY_MS) !== Math.floor(before / DAY_MS)) {
    const a = new Date(now)
    const b = new Date(before)
    if (a.getUTCFullYear() !== b.getUTCFullYear()) return Weight.Year
    if (a.getUTCMonth() !== b.getUTCMonth()) return Weight.Month
    return Weight.Day
  }
  const hours = Math.floor(now / HOUR_MS)
  if (hours !== Math.floor(before / HOUR_MS)) {
    const hour = ((hours % 24) + 24) % 24
    if (hour % 12 === 0) return Weight.Hour12
    if (hour % 6 === 0) return Weight.Hour6
    if (hour % 3 === 0) return Weight.Hour3
    return Weight.Hour
  }
  const minutes = Math.floor(now / MINUTE_MS)
  if (minutes !== Math.floor(before / MINUTE_MS)) {
    const minute = ((minutes % 60) + 60) % 60
    if (minute % 30 === 0) return Weight.Minute30
    if (minute % 15 === 0) return Weight.Minute15
    if (minute % 5 === 0) return Weight.Minute5
    return Weight.Minute
  }
  return Weight.Second
}

/** 当前这根相对上一根跨过的最高时间边界。 */
export function timeWeight(previous: number | null, time: number, zone: TimeZoneMode): number {
  // 不知道上一根时，拿「前一毫秒」比：整点开盘的算整点，零点开盘的算跨日。
  return weightBetween(wallTime(previous ?? time - 1, zone), wallTime(time, zone))
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()

/** 日期各部分的名字交给 Intl 写（月份名、几号、星期），按语言与字段缓存：建一个 DateTimeFormat 比用它贵得多。 */
function intlDate(locale: string, field: 'month' | 'day' | 'weekday', value: number): string {
  const key = `${locale}|${field}`
  let format = dateFormats.get(key)
  if (!format) {
    const options: Intl.DateTimeFormatOptions =
      field === 'month' ? { month: 'short' } : field === 'day' ? { day: 'numeric' } : { weekday: 'short' }
    dateFormats.set(key, (format = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })))
  }
  // month：0 到 11；day：1 到 31；weekday：0（周日）到 6。都拿 UTC 的一个固定年份拼出日期，只取名字，不受时区影响。
  const date =
    field === 'month'
      ? Date.UTC(2001, value, 15)
      : field === 'day'
        ? Date.UTC(2001, 0, value)
        : Date.UTC(2001, 0, 7 + value)
  return format.format(date)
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

function label(weight: number, time: number, zone: TimeZoneMode, hours: HourFormat, locale: string): string {
  const p = parts(time, zone)
  if (weight >= Weight.Year) return String(p.year)
  if (weight >= Weight.Month) return intlDate(locale, 'month', p.month)
  if (weight >= Weight.Day) return intlDate(locale, 'day', p.day)
  return formatTimeOfDay(p.hour, p.minute, weight >= Weight.Minute ? null : p.second, hours)
}

export type TimeTick = { index: number; time: number; label: string }

/**
 * 时间轴刻度挑选，照 TradingView / lightweight-charts 的 TickMarks：每根 K 线的级别只在数据变时算一次（末尾新增只补算新的）；
 * 挑刻度的规则对整段数据定义，只跟「至少隔几根」有关：按级别从高到低、同级从左到右，离已挑的不到 distance 根就跳过。
 * 平移只是从挑好的里取可见的那段，不会因为左右边进出 K 线而换刻度；缩放到「隔几根」变了才重挑。
 *
 * 只算可见范围附近，结果跟对整段数据算的一模一样（#1407：每次缩放对 100 万根整段重挑，一帧 100 多毫秒）。做法：
 * 一根级别严格高于它左右 distance - 1 根以内所有柱的，一定被挑中（谁也不比它先挑、也不挡它），并且把它两边隔开：
 * 它右边隔 distance 根以外的柱，被不被挑只看它右边；左边同理。所以从这样的「锚」到另一个锚之间单独算，结果与整段算的相同；
 * 找不到锚就取到数据的头或尾（那里本来就没有更外面的柱）。算出的一段多留可见宽度的余量，平移出这一段才重算。
 */
export class TimeMarks {
  private times: number[] = []
  private zone: TimeZoneMode = 'local'
  private hours: HourFormat = '24'
  private locale = DEFAULT_LOCALE
  private weights = new Uint8Array(0)
  private picked: { distance: number; from: number; to: number; indices: Int32Array } | null = null

  /** hours：时刻刻度写 24 小时还是 12 小时；locale：月份、几号的写法（只改标签，刻度的挑选不受影响）。 */
  sync(
    bars: readonly { time: number }[],
    zone: TimeZoneMode,
    hours: HourFormat = '24',
    locale: string = DEFAULT_LOCALE,
  ) {
    this.hours = hours
    this.locale = locale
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
    // 每根的墙上时间只算一次，下一根拿它当「上一根」。
    let before = from > 0 ? wallTime(bars[from - 1].time, zone) : 0
    for (let index = from; index < bars.length; index++) {
      const { time } = bars[index]
      const now = wallTime(time, zone)
      weights[index] = index > 0 ? weightBetween(before, now) : timeWeight(null, time, zone)
      before = now
      this.times.push(time)
    }
    this.weights = weights
    this.picked = null
  }

  /** 第 from 到 to 根里的刻度；distance：两个刻度至少隔几根。 */
  ticks(from: number, to: number, distance: number): TimeTick[] {
    const count = this.weights.length
    const first = Math.max(0, from)
    const last = Math.min(count - 1, to)
    if (last < first) return []
    const indices = this.pick(Math.max(1, Math.ceil(distance)), first, last)
    const out: TimeTick[] = []
    for (let k = lowerBound(indices, first); k < indices.length && indices[k] <= last; k++) {
      const index = indices[k]
      out.push({
        index,
        time: this.times[index],
        label: label(this.weights[index], this.times[index], this.zone, this.hours, this.locale),
      })
    }
    return out
  }

  /** 覆盖 first 到 last 的一段里挑中的序号（升序）；上次算的一段够用就直接用。 */
  private pick(distance: number, first: number, last: number): Int32Array {
    const cached = this.picked
    if (cached && cached.distance === distance && cached.from <= first && cached.to >= last) return cached.indices
    const margin = last - first + 1
    const from = this.anchor(Math.max(0, first - margin), distance, -1)
    const to = this.anchor(Math.min(this.weights.length - 1, last + margin), distance, 1)
    this.picked = { distance, from, to, indices: this.pickRange(from, to, distance) }
    return this.picked.indices
  }

  /**
   * 从 start 起往 side 方向（-1 往左，1 往右）找最近的锚：级别严格高于左右 distance - 1 根以内所有柱的那根。
   * 先在一段里找级别最高的几根（只有它们可能是锚），都不是就把段加倍；找不到就停在数据的头或尾。
   */
  private anchor(start: number, distance: number, side: -1 | 1): number {
    const { weights } = this
    const edge = side < 0 ? 0 : weights.length - 1
    for (let reach = Math.max(64, 4 * distance); ; reach *= 2) {
      const end = side < 0 ? Math.max(0, start - reach) : Math.min(weights.length - 1, start + reach)
      let top = 0
      for (let index = Math.min(start, end); index <= Math.max(start, end); index++) top = Math.max(top, weights[index])
      for (let step = 0; step <= Math.abs(end - start); step++) {
        const index = start + side * step
        if (weights[index] === top && this.isAnchor(index, distance)) return index
      }
      if (end === edge) return edge
    }
  }

  private isAnchor(index: number, distance: number): boolean {
    const { weights } = this
    const level = weights[index]
    const last = Math.min(weights.length - 1, index + distance - 1)
    for (let near = Math.max(0, index - distance + 1); near <= last; near++)
      if (near !== index && weights[near] >= level) return false
    return true
  }

  /** 对 from 到 to 这一段做挑选（from、to 是锚或数据的头尾）：级别从高到低、同级从左到右，挑中一根就挡住它前后 distance 根以内的。 */
  private pickRange(from: number, to: number, distance: number): Int32Array {
    const { weights } = this
    const byLevel = new Map<number, number[]>()
    for (let index = from; index <= to; index++) {
      const list = byLevel.get(weights[index])
      if (list) list.push(index)
      else byLevel.set(weights[index], [index])
    }
    const blocked = new Uint8Array(to - from + 1)
    const taken: number[] = []
    for (const level of [...byLevel.keys()].sort((a, b) => b - a)) {
      for (const index of byLevel.get(level)!) {
        if (blocked[index - from]) continue
        taken.push(index)
        const end = Math.min(to, index + distance - 1)
        for (let near = Math.max(from, index - distance + 1); near <= end; near++) blocked[near - from] = 1
      }
    }
    return Int32Array.from(taken.sort((a, b) => a - b))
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

/** 一根柱的时间拆成两截：日期（星期 + 日期）和时刻（时:分，或带秒）；日线及以上没有时刻。 */
export type BarTimeParts = { date: string; clock: string | null }

/**
 * 日期按选的格式写（不带星期；星期由十字线与数据窗口写在日期前面，照 TradingView，#294 主会话 2026-10-15 实测）。各格式的样子见 DateFormat。出处：#294 的实测评论（TradingView 日期格式下拉，2026-10-15 读取）。
 * 取舍（TradingView 没实测的写法，待核对）：数字格式月日补零；带月份名的格式（9月）月、日都不补零；两位年补零（'05）；
 * 季度、只有月份的格式不写几号，日内图和日线的十字线也照写，时刻不受影响。
 */
export function formatDate(
  year: number,
  month: number,
  day: number,
  format: DateFormat,
  locale: string = DEFAULT_LOCALE,
): string {
  const yyyy = String(year)
  const yy = pad(year % 100)
  const mm = pad(month + 1)
  const dd = pad(day)
  const mon = intlDate(locale, 'month', month)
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
  locale: string,
): BarTimeParts {
  // 日线及以上柱的时间戳是交易日的 UTC 0 点（TradingView 的约定），写的是那一天的日期：换成西边的时区会差一天，所以不换。
  const p = parts(time, daily ? 'utc' : zone)
  const day = formatDate(p.year, p.month, p.day, format.dateFormat, locale)
  const date = format.weekday ? `${intlDate(locale, 'weekday', p.weekday)} ${day}` : day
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
  locale: string = DEFAULT_LOCALE,
): string {
  return joinParts(crosshairTimeParts(time, zone, daily, seconds, format, locale))
}

/** 一根柱的时间怎么写要知道的选项：ChartOptions 里的同名几项（dayBars 见 ChartOptions）。 */
export type BarTimeOptions = {
  timeZone: TimeZoneMode
  intervalMs: number | null
  dayBars?: boolean
  timeFormat?: TimeFormat
  /** 来自 ChartOptions.localization：星期、月份名按它写；省略是 en-US。 */
  localization?: { locale: string }
}

/**
 * 一根 K 线的时间拆成日期和时刻，规则跟十字线下面的时间标签一样：周期到日线及以上只有日期；没有固定周期（非时间柱，
 * 一根可能只有几秒）或周期不是整分钟时时刻带秒（90 秒这类自定义秒周期的柱开在半分上，#2307）。宿主在图以外的地方（数据窗口）把日期和时刻分行写同一根柱的时间用它，
 * 免得两处的规则各写一份。
 */
export function barTimeParts(time: number, options: BarTimeOptions): BarTimeParts {
  const { timeZone, intervalMs } = options
  const daily = isDayBars(options)
  return crosshairTimeParts(
    time,
    timeZone,
    daily,
    !daily && (intervalMs === null || intervalMs % 60_000 !== 0),
    options.timeFormat ?? DEFAULT_TIME_FORMAT,
    options.localization?.locale ?? DEFAULT_LOCALE,
  )
}

/** 一根 K 线的时间写成一行，就是 barTimeParts 的两截接起来，跟十字线下面的时间标签一字不差。 */
export function formatBarTime(time: number, options: BarTimeOptions): string {
  return joinParts(barTimeParts(time, options))
}

/** 时刻（时:分:秒），集群统计的 Time 行用（照 ATAS 的 HH:mm:ss）。 */
export function formatClock(time: number, zone: TimeZoneMode): string {
  const p = parts(time, zone)
  return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
}

// 时间轴刻度照 TradingView：每根 K 线按它跨过的时间边界打分（年 > 月 > 日 > 整点 > 分钟 > 秒），
// 从分高的开始放，离已放的太近就跳过，所以缩小时只剩月、年。

export type TimeZoneMode = 'local' | 'utc'

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }

function parts(time: number, zone: TimeZoneMode): Parts {
  const date = new Date(time)
  return zone === 'utc'
    ? { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(), weekday: date.getUTCDay() }
    : { year: date.getFullYear(), month: date.getMonth(), day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds(), weekday: date.getDay() }
}

const enum Weight { Second = 10, Minute = 20, Minute5 = 22, Minute15 = 24, Minute30 = 26, Hour = 30, Hour3 = 32, Hour6 = 34, Hour12 = 36, Day = 50, Month = 60, Year = 70 }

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

function label(weight: number, time: number, zone: TimeZoneMode): string {
  const p = parts(time, zone)
  if (weight >= Weight.Year) return String(p.year)
  if (weight >= Weight.Month) return `${p.month + 1}月`
  if (weight >= Weight.Day) return `${p.day}日`
  if (weight >= Weight.Minute) return `${pad(p.hour)}:${pad(p.minute)}`
  return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
}

export type TimeTick = { index: number; x: number; label: string; weight: number }

/** candidates 按序号升序；previousTime 是第一根之前那根的时间（没有就传 null）。 */
export function pickTimeTicks(candidates: readonly { index: number; time: number; x: number }[], zone: TimeZoneMode, minDistance: number, previousTime: number | null = null): TimeTick[] {
  const scored = candidates.map((item, position) => ({
    index: item.index,
    x: item.x,
    time: item.time,
    weight: timeWeight(position === 0 ? previousTime : candidates[position - 1].time, item.time, zone),
  }))
  const order = [...scored].sort((a, b) => b.weight - a.weight || a.index - b.index)
  const placed: typeof scored = []
  for (const item of order) if (placed.every((other) => Math.abs(other.x - item.x) >= minDistance)) placed.push(item)
  return placed.sort((a, b) => a.index - b.index).map((item) => ({ index: item.index, x: item.x, weight: item.weight, label: label(item.weight, item.time, zone) }))
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 十字线下的完整时间；daily = 日线及以上只写日期。 */
export function formatCrosshairTime(time: number, zone: TimeZoneMode, daily: boolean, seconds = false): string {
  const p = parts(time, zone)
  const date = `${p.year}-${pad(p.month + 1)}-${pad(p.day)} ${WEEKDAYS[p.weekday]}`
  if (daily) return date
  return `${date} ${pad(p.hour)}:${pad(p.minute)}${seconds ? `:${pad(p.second)}` : ''}`
}

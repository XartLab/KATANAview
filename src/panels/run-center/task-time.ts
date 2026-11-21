// SPDX-License-Identifier: AGPL-3.0-only
import { isValidTimeZone, zonedParts, zonedWallToTime } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { formatHourMinute } from '../../time/format'
import { cityName, zoneLabel, type DisplayZone } from '../../time/zone'
import type { Task } from '../../connections/tasks'

// 运行中心里定时任务的「几点」怎么写（#2220）：任务的钟面时刻按任务自己的时区算（交易所任务是交易所的钟，其余是用户的显示时区或明写的时区），
// 列表与表单一律另写一份用户显示时区的时刻（决策记录 0023 的唯一入口 formatHourMinute）。例：「15:30 上海 · 你那边 08:30」。
// 只有「分」「时」都是单个整数的 cron 有一个固定的钟面时刻可换算；`*/5`、范围、列表这类不是一个时刻，只写时区名，不编。

export type Clock = { hour: number; minute: number }

/** 收盘后触发的钟面时刻：A 股 15:00 收盘后留 5 分钟，与服务端 AFTER_CLOSE 同一个数（packages/service/src/tasks/task.ts，起步值，待定，#1981）。 */
const AFTER_CLOSE_CLOCK: Clock = { hour: 15, minute: 5 }
/** A 股交易所的时区：跟市场日历走的任务（只在 A 股交易日、收盘后）存它，不随用户所在地的夏令时挪（#2220，与服务端 CN_EXCHANGE_ZONE 同一个值）。 */
export const CN_EXCHANGE_ZONE = 'Asia/Shanghai'

/** cron 的「分 时」两段都是单个整数时，它触发的钟面时刻；否则是 null。 */
export function cronClock(cron: string): Clock | null {
  const fields = cron.trim().split(/\s+/)
  const [minute, hour] = fields
  if (fields.length !== 5 || !/^\d{1,2}$/.test(minute!) || !/^\d{1,2}$/.test(hour!)) return null
  const clock = { hour: Number(hour), minute: Number(minute) }
  return clock.hour <= 23 && clock.minute <= 59 ? clock : null
}

export type ClockInZones = {
  /** 任务时区里的钟面时刻 HH:MM。 */
  task: string
  /** 同一刻在显示时区里的 HH:MM。 */
  display: string
  /** 两边写出来一样（显示时区就是任务时区，或偏移相同）。 */
  same: boolean
}

/**
 * 任务时区里的钟面时刻，换成显示时区是几点。日期取 now 那一刻在任务时区里的这一天：显示时区或任务时区有夏令时，偏移按这一天算。
 * 任务时区不是 IANA 名（'local'，服务所在机器的时区；或写错了）换算不了，回 null。
 */
export function clockInZones(clock: Clock, zone: string, display: DisplayZone, now: number): ClockInZones | null {
  if (zone === 'local' || !isValidTimeZone(zone)) return null
  const day = zonedParts(now, zone)
  const at = zonedWallToTime(
    { year: day.year, month: day.month, day: day.day, hour: clock.hour, minute: clock.minute },
    zone,
  )
  const task = formatHourMinute(at, zone)
  const shown = formatHourMinute(at, display)
  return { task, display: shown, same: task === shown }
}

/** 这个任务按哪个时区算（服务算出来的优先；旧服务没给就看任务里明写的）。 */
const zoneOf = (task: Pick<Task, 'trigger' | 'schedule'>): string | null =>
  task.schedule?.zone ?? (task.trigger.kind === 'cron' ? (task.trigger.timezone ?? null) : null)

/**
 * 列表里一个定时任务「几点」的写法；手动与事件触发的任务、算不出的回 null。
 * 例：「15:30 上海 · 你那边 08:30」（交易所任务）、「08:00 伦敦」（显示时区就是任务时区）、
 * 「0 9,15 * * *」这类没有固定时刻的只写时区名；服务没收到过用户的显示时区、用了兜底时末尾加「时区未设」。
 */
export function scheduleWhen(
  task: Pick<Task, 'trigger' | 'schedule'>,
  display: DisplayZone,
  now: number,
): string | null {
  const { trigger } = task
  const zone = trigger.kind === 'afterClose' ? CN_EXCHANGE_ZONE : zoneOf(task)
  if (zone === null || (trigger.kind !== 'cron' && trigger.kind !== 'afterClose')) return null
  const clock = trigger.kind === 'afterClose' ? AFTER_CLOSE_CLOCK : cronClock(trigger.cron)
  const converted = clock && clockInZones(clock, zone, display, now)
  const parts: string[] = converted
    ? [`${converted.task} ${cityName(zone)}`, ...(converted.same ? [] : [`${t`你那边`} ${converted.display}`])]
    : [zone === 'local' ? t`服务所在机器的时区` : zone]
  if (task.schedule?.unset) parts.push(t`时区未设，先按上海算`)
  return parts.join(' · ')
}

/** 表单里 cron 输入框下面的一行：这个 cron 的钟面按哪个时区读（交易所的钟、明写的时区、还是跟着显示时区），换成显示时区是几点。 */
export function formHint(
  draft: { cron: string; timezone: string; tradingDays: boolean },
  display: DisplayZone,
  now: number,
): string {
  const zone = draft.tradingDays ? CN_EXCHANGE_ZONE : draft.timezone.trim()
  if (zone === '') return t`时刻按你的显示时区：${zoneLabel(display, now)}`
  if (zone !== 'local' && !isValidTimeZone(zone)) return t`不认识这个时区`
  const label = zoneLabel(zone, now)
  const head = draft.tradingDays ? t`时刻按交易所的钟：${label}` : t`时刻按 ${label}`
  const clock = cronClock(draft.cron)
  const converted = clock && clockInZones(clock, zone, display, now)
  return converted && !converted.same ? `${head} · ${t`你那边`} ${converted.display}` : head
}

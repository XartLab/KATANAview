// SPDX-License-Identifier: AGPL-3.0-only
// 出处：移植自 TraderAlice/OpenAlice master 89f6eed（AGPL-3.0，2026-11-14 读取）的 src/core/schedule-expr.ts，逻辑未改，只改了 import 后缀与 `local` 的说明（#2220 起说明里加了任务层的时区来源）。
// 纯函数、没有自己的时钟（每个函数都收一个 afterMs）。三种：at（一次的 ISO 时刻）、every（间隔 "2h" "30m"）、cron（5 段：分 时 日 月 周，可带 IANA 时区；
// 不带时区按服务所在机器的本地时区；任务层（task.ts 的 taskZone）不会交下来不带时区的 cron：交易所任务按上海、其余按用户的显示时区，#2220）。cron 的 catchUp 是错过的策略：缺省或 true 是开服务后补跑一次，false 是跳过、等下一个日历时刻。

import { CronExpressionParser } from 'cron-parser'

import { parseDuration } from './duration.ts'

/** `local` is a product-level sentinel, not an IANA timezone. It deliberately
 * means "the machine running OpenAlice" so local-life reminders retain their
 * intent when a user runs Alice somewhere else. Market-clock schedules should
 * name their real IANA zone instead (for example `America/New_York`) so DST is
 * part of the schedule rather than an undocumented UTC offset. */
export const LOCAL_SCHEDULE_TIMEZONE = 'local' as const

export type Schedule =
  | { kind: 'at'; at: string }
  | { kind: 'every'; every: string }
  | {
      kind: 'cron'
      cron: string
      timezone?: string
      /**
       * Missed-fire policy. Omit or `true` keeps a due occurrence until a run
       * is accepted (same as `every`). `false` consumes the slot and waits for
       * the next calendar time.
       */
      catchUp?: boolean
    }

/** True when a missed admission should stay due instead of advancing the clock. */
export function scheduleCatchesUp(schedule: Schedule): boolean {
  return schedule.kind !== 'cron' || schedule.catchUp !== false
}

/** True for OpenAlice's `local` sentinel or a timezone understood by Intl.
 * Kept next to evaluation so file validation and the scanner cannot disagree. */
export function isValidScheduleTimezone(timezone: string): boolean {
  if (timezone === LOCAL_SCHEDULE_TIMEZONE) return true
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format()
    return true
  } catch {
    return false
  }
}

/** Resolve the product-level timezone to the concrete IANA timezone expected
 * by cron-parser. Omitted remains local for backwards compatibility with every
 * existing Issue file written before timezone was explicit. */
export function resolveScheduleTimezone(timezone?: string): string {
  if (timezone && timezone !== LOCAL_SCHEDULE_TIMEZONE) return timezone
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/** The next fire time strictly after `afterMs`, or null if none / unparseable. */
export function computeNextRun(schedule: Schedule, afterMs: number): number | null {
  switch (schedule.kind) {
    case 'at': {
      const t = new Date(schedule.at).getTime()
      return Number.isNaN(t) ? null : t > afterMs ? t : null
    }
    case 'every': {
      const ms = parseDuration(schedule.every)
      return ms ? afterMs + ms : null
    }
    case 'cron':
      return nextCronFire(schedule.cron, afterMs, schedule.timezone)
  }
}

/**
 * Parse OpenAlice's deliberately narrow 5-field cron contract (minute hour dom
 * month dow). cron-parser supplies calendar/DST correctness; the field-count
 * guard prevents its optional seconds field and aliases from silently widening
 * the Issue file format.
 * Returns the next fire time after `afterMs`, or null if unparseable.
 */
export function nextCronFire(expr: string, afterMs: number, timezone?: string): number | null {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return null
  if (timezone && !isValidScheduleTimezone(timezone)) return null
  try {
    const parsed = CronExpressionParser.parse(expr, {
      currentDate: new Date(afterMs),
      tz: resolveScheduleTimezone(timezone),
    })
    return parsed.next().getTime()
  } catch {
    return null
  }
}

/** Write-time validation shared by schedule editors and mutation owners.
 * Keep the file reader permissive so historical invalid schedules remain inspectable.
 * No clock/marker changes: this only validates the declaration, never schedules a run.
 */
export function scheduleValidationError(
  value: unknown,
): 'invalid_schedule' | 'invalid_interval' | 'invalid_cron' | 'invalid_timezone' | 'invalid_at' | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid_schedule'
  const schedule = value as Record<string, unknown>
  switch (schedule.kind) {
    case 'every': {
      if (typeof schedule.every !== 'string') return 'invalid_interval'
      const ms = parseDuration(schedule.every)
      return ms !== null && Number.isFinite(ms) && ms > 0 ? null : 'invalid_interval'
    }
    case 'at': {
      if (typeof schedule.at !== 'string') return 'invalid_at'
      const parts = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(
        schedule.at,
      )
      if (!parts || !Number.isFinite(Date.parse(schedule.at))) return 'invalid_at'
      const [, year, month, day] = parts
      const days = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()
      return Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= days ? null : 'invalid_at'
    }
    case 'cron': {
      if (
        schedule.timezone !== undefined &&
        (typeof schedule.timezone !== 'string' || !isValidScheduleTimezone(schedule.timezone))
      )
        return 'invalid_timezone'
      if (schedule.catchUp !== undefined && typeof schedule.catchUp !== 'boolean') return 'invalid_schedule'
      if (typeof schedule.cron !== 'string') return 'invalid_cron'
      // Reuse the evaluator's field-count, calendar and timezone semantics.
      // A fixed baseline keeps validation independent of the browser clock.
      return nextCronFire(schedule.cron, Date.UTC(2000, 0, 1), schedule.timezone as string | undefined) === null
        ? 'invalid_cron'
        : null
    }
    default:
      return 'invalid_schedule'
  }
}

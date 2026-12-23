// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart/datafeed'
import { isTradingDay } from './rules'
import { SH_SZ_RULES } from './rules-cn'

// A 股一个交易日的分钟柱齐不齐（#2651 X02、#3031）：纯函数，不带 Node 与 DOM，服务据此决定一块分钟线能不能写进历史块缓存。
// 思路参考 TSP 2eb4920 backend/app/services/data_integrity.py，2026-12-23 读（shy3130/tick-stock-panel，MIT）：
// 只校验今天之前、已经收盘的交易日（盘中的「快照」不当权威历史）；按交易日历判缺口，休市日不算缺；停牌那天没有柱是残留不是缺。
// 我们按本仓库的口径用 TypeScript 重写，不拷代码；和 TSP 的不同：TSP 只看日 K 分区在不在、写入时刻早不早于收盘，
// 这里按交易时段模板逐根对：每个周期每天该有哪几根柱，多一根、少一根都不算齐。
//
// 时段模板由 rules-cn.ts 的沪深时段推导（北交所的连续竞价与收盘集合竞价时段相同）：
// 连续竞价 09:30–11:30、13:00–14:57 加收盘集合竞价 14:57–15:00，合成上午 09:30–11:30、下午 13:00–15:00 两段，各 120 分钟，一天 240 分钟。
// 柱按开盘时间记（服务的 periods.ts：上游标结束时刻，开盘 = 结束 − 周期），每段从段首起每 m 分钟一根，所以每天
//   1 分钟 240 根、5 分钟 48 根、15 分钟 16 根、30 分钟 8 根、60 分钟 4 根（= 240 / m；60 分钟是 09:30、10:30、13:00、14:00，不按整点切）。
// 开盘集合竞价（09:15–09:25）成交的那一笔：有的上游在 1 分钟线里单列一根标 09:30（开盘时间就成了 09:29，2026-12-23 未核对真接口，待核对），
// 我们的口径是并进开盘第一根（mergeOpeningAuction）：开盘价取竞价那根的、量相加、高低取两根的极值，收盘价是第一根的。

export const CN_MINUTE_PERIODS = [1, 5, 15, 30, 60] as const
export type CnMinutePeriod = (typeof CN_MINUTE_PERIODS)[number]

const MINUTE = 60_000
const DAY = 86_400_000
const BEIJING = 8 * 3_600_000

const clockOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** 一天里交易的几段（北京时间，分钟数，[from, to)）：连续竞价与收盘集合竞价连起来的段。 */
function tradingSegments(): readonly [number, number][] {
  const spans = SH_SZ_RULES.sessions
    .filter((span) => span.phase === 'continuous' || span.phase === 'close_auction')
    .map((span): [number, number] => [clockOf(span.from), clockOf(span.to)])
  const merged: [number, number][] = []
  for (const [from, to] of spans) {
    const last = merged.at(-1)
    if (last && last[1] === from) last[1] = to
    else merged.push([from, to])
  }
  return merged
}

const SEGMENTS = tradingSegments()
/** 收盘时刻（北京时间，分钟数）：15:00。 */
const CLOSE = SEGMENTS.at(-1)![1]
/** 开盘时刻（北京时间，分钟数）：09:30。 */
const OPEN = SEGMENTS[0][0]

/** 这个周期一天里每根柱的开盘时刻（北京时间，从 0 点起的分钟数），升序。 */
export function minuteSlots(minutes: CnMinutePeriod): number[] {
  const slots: number[] = []
  for (const [from, to] of SEGMENTS) for (let at = from; at + minutes <= to; at += minutes) slots.push(at)
  return slots
}

/** 这个周期一天该有几根柱（240 / m）。 */
export const barsPerDay = (minutes: CnMinutePeriod): number => minuteSlots(minutes).length

/** 北京时间那天 0 点的毫秒 epoch。 */
export const beijingMidnight = (date: string): number => Date.parse(`${date}T00:00:00Z`) - BEIJING

/** 毫秒 epoch 在北京是哪天（'YYYY-MM-DD'）。 */
export const beijingDay = (time: number): string => new Date(time + BEIJING).toISOString().slice(0, 10)

/**
 * 把开盘前的那一根（开盘时间早于 09:30 的，开盘集合竞价）并进当天 09:30 那根：开盘价用竞价的，高低取两根的极值，量相加，收盘价是 09:30 那根的。
 * 当天没有 09:30 那根时，竞价那根挪到 09:30 当第一根。别的柱原样不动；输入要升序，输出升序。
 */
export function mergeOpeningAuction(bars: readonly Bar[]): Bar[] {
  const out: Bar[] = []
  let pending: Bar | null = null
  for (const bar of bars) {
    const day = beijingMidnight(beijingDay(bar.time))
    const open = day + OPEN * MINUTE
    if (bar.time < open) {
      pending = pending ? combine(pending, bar, open) : { ...bar, time: open }
      continue
    }
    if (pending && bar.time === open && beijingDay(pending.time) === beijingDay(bar.time)) {
      out.push(combine(pending, bar, open))
      pending = null
      continue
    }
    if (pending) out.push(pending)
    pending = null
    out.push(bar)
  }
  if (pending) out.push(pending)
  return out
}

/** 两根柱合成一根（first 在前），时间记成 time。 */
function combine(first: Bar, second: Bar, time: number): Bar {
  return {
    time,
    open: first.open,
    high: Math.max(first.high, second.high),
    low: Math.min(first.low, second.low),
    close: second.close,
    volume: first.volume + second.volume,
  }
}

/**
 * 一个交易日的分钟柱齐不齐：
 * - complete：已收盘，柱的开盘时间正好是时段模板的那几根，一根不多一根不少。可以存。
 * - closed：休市日（周末、节假日），本来就没有柱，0 根就是齐的。可以存（空块）。
 * - open：还没收盘（今天、或者更晚的日子），盘中的不是定稿。不存。
 * - empty：交易日却一根柱都没有：停牌，或者上游没有这天（超出了它能回溯的范围）。不算缺，但分不清是哪种，不存。
 * - partial：有柱但对不上模板（缺了几根、多了模板外的、半天停牌只有半天）。不存，reason 写清。
 */
export type MinuteDayVerdict =
  | { status: 'complete' | 'closed' | 'open' | 'empty' }
  | { status: 'partial'; missing: number; extra: number; reason: string }

/**
 * 判一个北京交易日（date，'YYYY-MM-DD'）的 minutes 分钟柱齐不齐。times 是那天的柱的开盘时间（毫秒 epoch，不要求排好、不能有别的日子的）；
 * now 是现在（毫秒 epoch）：那天北京时间 15:00 之前都算还没收盘。
 */
export function checkMinuteDay(
  date: string,
  minutes: CnMinutePeriod,
  times: readonly number[],
  now: number,
): MinuteDayVerdict {
  const midnight = beijingMidnight(date)
  if (now < midnight + CLOSE * MINUTE) return { status: 'open' }
  if (!isTradingDay(date, SH_SZ_RULES.calendar))
    return times.length === 0 ? { status: 'closed' } : partialOf(0, times.length)
  if (times.length === 0) return { status: 'empty' }
  const expected = new Set(minuteSlots(minutes).map((slot) => midnight + slot * MINUTE))
  const seen = new Set<number>()
  let extra = 0
  for (const time of times) {
    if (!expected.has(time) || seen.has(time)) extra += 1
    seen.add(time)
  }
  const missing = [...expected].filter((time) => !seen.has(time)).length
  return missing === 0 && extra === 0 ? { status: 'complete' } : partialOf(missing, extra)
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 不齐的原因写进服务日志（history-cache.ts 的 accept），不进界面 */
function partialOf(missing: number, extra: number): MinuteDayVerdict {
  const parts = [missing > 0 ? `少 ${missing} 根` : '', extra > 0 ? `多 ${extra} 根模板外的` : ''].filter(Boolean)
  return { status: 'partial', missing, extra, reason: parts.join('、') }
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/** checkMinuteRange 的结果：ok 是整段都能存；不能存时 reason 写第一个不齐的日子与原因。 */
export type MinuteRangeVerdict = { ok: true } | { ok: false; date: string; verdict: MinuteDayVerdict; reason: string }

/**
 * 判 [start, end)（毫秒 epoch）这一段的分钟柱能不能整段存：段里每个北京日子都得是 complete 或 closed。
 * 段可以跨几天（60 分钟线的缓存块是 7 天）；bars 是这一段的柱（升序）。段的两头不必对齐北京的 0 点：按柱落在哪天分组，
 * 段里摸到的每个北京日子都判（只摸到一部分的那天也要齐，否则存进去的就是半天）。
 */
export function checkMinuteRange(
  start: number,
  end: number,
  minutes: CnMinutePeriod,
  bars: readonly Pick<Bar, 'time'>[],
  now: number,
): MinuteRangeVerdict {
  const byDay = new Map<string, number[]>()
  for (const bar of bars) {
    const day = beijingDay(bar.time)
    let list = byDay.get(day)
    if (!list) byDay.set(day, (list = []))
    list.push(bar.time)
  }
  for (let day = beijingDay(start); beijingMidnight(day) < end; day = beijingDay(beijingMidnight(day) + DAY)) {
    const midnight = beijingMidnight(day)
    // 这天的交易时段整个落在段外（段从这天收盘之后才开始、或在开盘之前就结束），这天跟这一段无关。
    if (midnight + CLOSE * MINUTE <= start || midnight + OPEN * MINUTE >= end) {
      if (byDay.has(day)) return refuse(day, partialOf(0, byDay.get(day)!.length))
      continue
    }
    const verdict = checkMinuteDay(day, minutes, byDay.get(day) ?? [], now)
    if (verdict.status !== 'complete' && verdict.status !== 'closed') return refuse(day, verdict)
  }
  return { ok: true }
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 同上，日志里的原因 */
const REASONS: Record<Exclude<MinuteDayVerdict['status'], 'partial' | 'complete' | 'closed'>, string> = {
  open: '还没收盘',
  empty: '交易日没有柱（停牌，或上游没有这天）',
}
/* oxlint-enable katana-i18n/no-cjk-literal */

function refuse(date: string, verdict: MinuteDayVerdict): MinuteRangeVerdict {
  const why = verdict.status === 'partial' ? verdict.reason : REASONS[verdict.status as keyof typeof REASONS]
  return { ok: false, date, verdict, reason: `${date} ${why}` }
}

/** 图表的周期 id → 分钟数；不是 A 股的分钟周期是 null。 */
export function cnMinutePeriodOf(interval: string): CnMinutePeriod | null {
  const table: Record<string, CnMinutePeriod> = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60 }
  return table[interval] ?? null
}

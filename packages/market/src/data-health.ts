// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock } from './rules'

// A 股数据体检的判据（#2787，TSP X14 / X15 / X16）：日 K 行判据、停牌识别、分钟某交易日应有几根、分钟缺口、盘中快照残留、汇总成画像。
// 纯函数，不碰仓库与时钟（「今天」「现在」都由调用方给），方便以后整块搬去 Rust。
// 口径照 tick-stock-panel（MIT，提交 ef7a9c9，2026-12-08 读源码），按我们的写法重写，没有搬代码：
// - 日 K 数值判据：packages/tivelo-data/src/tivelo_data/legacy/daily_validation.py 的 _daily_validation / invalid_daily_rows；
// - 分钟应有根数、缺口判定、截断：backend/app/services/minute_gaps.py 的 _expected_bars_for、incomplete_minute_groups、
//   estimate_missing_bars、scan_minute_gaps；
// - 盘中快照：backend/app/services/data_integrity.py 的 _is_snapshot 与文件头的判据（15:30 定版线，今天不校验）。
// 金样例 data-health.golden.json 是用 TSP 的这些函数跑出来的（生成方式写在 JSON 里），data-health.test.ts 逐条对。
//
// 比 TSP 多的（A 股特化，TSP 没有）：
// - 日 K 的日期不是 A 股交易日（按 rules-cn 的休市日历，不按工作日近似）另列一条判据 non-trading-day；
// - 停牌除了 TSP 的「零价」（量 0、开高低 0、收 ≥ 0），还认「零量平价」（量 0、开高低收相等且为正：不少数据源停牌日给昨收）；
//   两种都不算坏行，单独计停牌。
// 跟 TSP 不一样的一处：截断。TSP 扫到第 limit 条就停、标 truncated（恰好 limit 条也标）；这里扫完，只返回前 limit 条，
// total 写实际有几条，truncated 只在真有没返回的时才标（不变量：不悄悄截断，也不把没截的说成截了）。

/** 尾盘定版线（北京时间）：TSP CLOSE_CUTOFF = 15:30，科创 / 创业板盘后固定价格交易到 15:30 才停（rules-cn.ts 的时段表）。 */
export const CLOSE_CUTOFF = '15:30'
/** 完整交易日的分钟根数：09:30–11:30、13:00–15:00（TSP FULL_DAY_BARS）。 */
export const FULL_DAY_BARS = 240
/** 根数够应有的 90% 算完整（TSP COMPLETE_RATIO：实盘落盘常见 238–241 根的浮动）。 */
export const COMPLETE_RATIO = 0.9
/** 一次体检最多返回几条分钟缺口（TSP MAX_GAP_ROWS：全市场的缺口清单不撑爆响应）。超出的照实写 total 并标截断。 */
export const MAX_GAP_ROWS = 2000

const TIME_ZONE = 'Asia/Shanghai'

// ---------------------------------------------------------------------------- 日 K 行

/** 一行日 K；null 是缺值（仓库里存不出缺值，判据照 TSP 也认它，方便别的来源与金样例）。日期是交易所当地日 'YYYY-MM-DD'。 */
export type DailyRowInput = {
  symbol: string | null
  date: string | null
  open: number | null
  high: number | null
  low: number | null
  close: number | null
  volume: number | null
  /** 成交额：没有这一列就不给（判据只在有这一列时才查，同 TSP）。 */
  amount?: number | null
}

/** 判据 id，按 TSP 的次序；non-trading-day 是我们加的（A 股交易日历）。 */
export const DAILY_CHECKS = [
  'symbol-missing',
  'date-invalid',
  'volume-invalid',
  'open-invalid',
  'high-invalid',
  'low-invalid',
  'close-invalid',
  'non-positive-price',
  'high-below',
  'low-above',
  'date-mismatch',
  'amount-invalid',
  'non-trading-day',
] as const
export type DailyCheck = (typeof DAILY_CHECKS)[number]

/** 命中的一条判据。undetermined：判据算出来是空值（有缺值参与比较），照 TSP 的 fill_null(True) 当坏行，界面写「无法判定」。 */
export type DailyHit = { check: DailyCheck; undetermined: boolean }

// 三值逻辑（true / false / null），照 polars 的 Kleene 语义：与里有 false 就是 false，或里有 true 就是 true，其余有 null 就是 null。
type Tri = boolean | null
const and = (...values: Tri[]): Tri => (values.includes(false) ? false : values.includes(null) ? null : true)
const or = (...values: Tri[]): Tri => (values.includes(true) ? true : values.includes(null) ? null : false)
const not = (value: Tri): Tri => (value === null ? null : !value)
const fill = (value: Tri, fallback: boolean): boolean => value ?? fallback

// 浮点比较照 polars 的全序：NaN 比任何数都大、NaN 等于 NaN；缺值参与比较得 null。
function order(a: number, b: number): number {
  const an = Number.isNaN(a)
  const bn = Number.isNaN(b)
  if (an || bn) return an === bn ? 0 : an ? 1 : -1
  return a < b ? -1 : a > b ? 1 : 0
}
const cmp = (a: number | null, b: number | null, test: (sign: number) => boolean): Tri =>
  a === null || b === null ? null : test(order(a, b))
const eq = (a: number | null, b: number) => cmp(a, b, (s) => s === 0)
const lt = (a: number | null, b: number | null) => cmp(a, b, (s) => s < 0)
const gt = (a: number | null, b: number | null) => cmp(a, b, (s) => s > 0)
const le = (a: number | null, b: number) => cmp(a, b, (s) => s <= 0)
const ge = (a: number | null, b: number) => cmp(a, b, (s) => s >= 0)
/**
 * polars max_horizontal / min_horizontal：跳过缺值，全缺是 null；NaN 也跳过（只剩 NaN 才是 NaN）。
 * 金样例「收盘 NaN」（高 10.5 不小于 max(开 10, 收 NaN, 低 9.8)）与「开盘 NaN 且其余是停牌形状」两条定的。
 */
function extreme(values: (number | null)[], pick: 1 | -1): number | null {
  const present = values.filter((value): value is number => value !== null)
  const numbers = present.filter((value) => !Number.isNaN(value))
  if (numbers.length === 0) return present.length ? Number.NaN : null
  return numbers.reduce((best, value) => (order(value, best) * pick > 0 ? value : best))
}
const finiteOrNull = (value: number | null): Tri => (value === null ? null : Number.isFinite(value))

const isDate = (value: string | null): value is string =>
  value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

/** 停牌零价：量 0、开高低都是 0、收 ≥ 0（TSP 的 halted；有缺值时不算停牌）。 */
function zeroPriceHalt(row: DailyRowInput): boolean {
  return fill(and(eq(row.volume, 0), eq(row.open, 0), eq(row.high, 0), eq(row.low, 0), ge(row.close, 0)), false)
}

/**
 * 一行日 K 命中哪些判据（空数组 = 这行没问题，可能是停牌）。day：这行应该属于哪一天（TSP 的「日期与文件分区不符」）；
 * calendar：给了就再查这一天是不是交易日（'cn' 是 A 股三所的休市日历）。
 */
export function dailyRowChecks(row: DailyRowInput, options: { day?: string; calendar?: string } = {}): DailyHit[] {
  const { open, high, low, close, volume } = row
  const halted = zeroPriceHalt(row)
  const prices = [open, high, low, close]
  const date = isDate(row.date) ? row.date : null
  const symbol = row.symbol === null ? null : row.symbol
  const checks: [DailyCheck, Tri][] = [
    ['symbol-missing', symbol === null || symbol.trim() === ''],
    ['date-invalid', date === null],
    ['volume-invalid', volume === null ? true : or(not(finiteOrNull(volume)), lt(volume, 0))],
    ['open-invalid', open === null || !Number.isFinite(open)],
    ['high-invalid', high === null || !Number.isFinite(high)],
    ['low-invalid', low === null || !Number.isFinite(low)],
    ['close-invalid', close === null || !Number.isFinite(close)],
    ['non-positive-price', and(!halted, or(...prices.map((p) => le(p, 0))))],
    ['high-below', and(!halted, lt(high, extreme([open, close, low], 1)))],
    ['low-above', and(!halted, gt(low, extreme([open, close, high], -1)))],
  ]
  if (options.day !== undefined) checks.push(['date-mismatch', date === null ? null : date !== options.day])
  if ('amount' in row) {
    const amount = row.amount ?? null
    checks.push(['amount-invalid', fill(or(lt(amount, 0), not(finiteOrNull(amount))), false)])
  }
  if (options.calendar !== undefined && date !== null && !isTradingDay(date, options.calendar))
    checks.push(['non-trading-day', true])
  return checks
    .filter(([, value]) => value !== false)
    .map(([check, value]) => ({ check, undetermined: value === null }))
}

/** 停牌的两种样子：zero-price 是 TSP 的停牌零价；flat-no-volume 是零量平价（数据源停牌日给昨收，我们加的）。 */
export type HaltShape = 'zero-price' | 'flat-no-volume'

/** 这行是不是停牌行（不算坏行、单独计）。有判据命中的行不是停牌（是坏行）。 */
export function haltShape(row: DailyRowInput): HaltShape | null {
  if (dailyRowChecks(row).length > 0) return null
  if (zeroPriceHalt(row)) return 'zero-price'
  const { open, high, low, close, volume } = row
  if (volume === 0 && open !== null && open > 0 && open === high && open === low && open === close)
    return 'flat-no-volume'
  return null
}

// ---------------------------------------------------------------------------- 盘中快照

/**
 * 这一天的日 K 是不是盘中快照：写入时刻（北京时间）就在这一天、早于 15:30 定版线（TSP _is_snapshot）。
 * 调用方先排除「今天」（今天的还在更新，不校验）；写入时刻不知道是 false。
 */
export function isIntradaySnapshot(day: string, fetchedAt: number | null): boolean {
  if (fetchedAt === null || !Number.isFinite(fetchedAt)) return false
  const local = localClock(fetchedAt, TIME_ZONE)
  return local.date === day && local.clock < CLOSE_CUTOFF
}

/** 北京时间的「今天」与「现在几点几分」。 */
export function shanghaiNow(time: number): { date: string; hour: number; minute: number } {
  const local = localClock(time, TIME_ZONE)
  return { date: local.date, hour: Number(local.clock.slice(0, 2)), minute: Number(local.clock.slice(3, 5)) }
}

// ---------------------------------------------------------------------------- 分钟

/** 某交易日应有几根分钟线：历史日 240；今天按已开盘的分钟折算（午休停在 120，未开盘是 0，不判定）。照 TSP _expected_bars_for。 */
export function expectedMinuteBars(tradeDate: string, today: string, now: { hour: number; minute: number }): number {
  if (tradeDate !== today) return FULL_DAY_BARS
  const { hour: h, minute: m } = now
  if (h < 9 || (h === 9 && m < 30)) return 0
  if (h < 11 || (h === 11 && m <= 30)) return (h - 9) * 60 + m - 30
  if (h < 13) return 120
  if (h < 15) return 120 + (h - 13) * 60 + m
  return FULL_DAY_BARS
}

/** 根数不够应有的 90% 就是不完整。 */
export const isMinuteDayIncomplete = (bars: number, expected: number) => bars < expected * COMPLETE_RATIO

const minuteOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/**
 * 一只品种一个交易日估计缺几根（重取前后各算一次，看补上了多少）：上午、下午各自数不同的分钟（09:30–11:30、13:00–15:00，含两端，
 * 兼容按开盘时刻与按收盘时刻标的两种分钟源），各自封顶后相加。照 TSP estimate_missing_bars。
 * minutes 是交易所当地的 'HH:MM'；不是交易日回 0（TSP 只看周六日，这里默认也一样，调用方给交易日历）。
 */
export function estimateMissingBars(
  minutes: readonly string[],
  tradeDate: string,
  now: { date: string; hour: number; minute: number },
  tradingDay: (date: string) => boolean = (date) => {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    return weekday !== 0 && weekday !== 6
  },
): number {
  if (!tradingDay(tradeDate)) return 0
  const expected = expectedMinuteBars(tradeDate, now.date, now)
  const limit = tradeDate === now.date ? now.hour * 60 + now.minute : Infinity
  const morning = new Set<number>()
  const afternoon = new Set<number>()
  for (const clock of minutes) {
    const at = minuteOf(clock)
    if (at > limit) continue
    if (at >= 570 && at <= 690) morning.add(at)
    if (at >= 780 && at <= 900) afternoon.add(at)
  }
  const morningCap = Math.min(expected, FULL_DAY_BARS / 2)
  const afternoonCap = expected - morningCap
  return expected - Math.min(morning.size, morningCap) - Math.min(afternoon.size, afternoonCap)
}

/** 一只品种一个交易日的分钟概况（调用方从仓库数出来）。 */
export type MinuteDayInput = {
  instrument: string
  /** 交易所当地日 'YYYY-MM-DD'。 */
  date: string
  /** 不同的分钟有几根。 */
  minutes: number
  /** 第一根与最后一根的当地时刻 'HH:MM'。 */
  first: string | null
  last: string | null
  /** 整日每根都零成交；null 是不知道（没有成交字段）。 */
  zeroActivity: boolean | null
  /** 同日日线有没有成交；null 是核对不了（没有那天的日线）。 */
  dailyActive: boolean | null
}

export type MinuteGap = {
  instrument: string
  date: string
  actual: number
  expected: number
  missing: number
  first: string | null
  last: string | null
}

export type MinuteScan = {
  /** 按日期升序、同一天里根数少的在前；最多 limit 条。 */
  gaps: MinuteGap[]
  /** 实际一共几条缺口（不受 limit 限制）。 */
  total: number
  /** 有没返回的缺口（total > limit）。 */
  truncated: boolean
  /** 整日零成交且日线也没成交：停牌，不算缺口（单独列）。 */
  halted: { instrument: string; date: string }[]
  /** 参与判定的交易日数（今天还没开盘的不算）。 */
  scannedDays: number
}

/**
 * 分钟缺口：每个（品种，交易日）不够应有根数 90% 的列出来；整日零成交且同日日线也没成交的是停牌，单列不算缺口；
 * 日线核对不了（没有那天的日线）时照原判定，不掩盖真缺。照 TSP scan_minute_gaps / incomplete_minute_groups。
 */
export function scanMinuteGaps(
  days: readonly MinuteDayInput[],
  options: { today: string; now: { hour: number; minute: number }; limit?: number },
): MinuteScan {
  const limit = options.limit ?? MAX_GAP_ROWS
  const byDate = new Map<string, MinuteDayInput[]>()
  for (const day of days) byDate.set(day.date, [...(byDate.get(day.date) ?? []), day])
  const all: MinuteGap[] = []
  const halted: MinuteScan['halted'] = []
  let scannedDays = 0
  for (const date of [...byDate.keys()].sort()) {
    const expected = expectedMinuteBars(date, options.today, options.now)
    if (expected <= 0) continue
    scannedDays++
    const gaps: MinuteGap[] = []
    for (const day of byDate.get(date)!) {
      if (day.zeroActivity === true && day.dailyActive === false) {
        halted.push({ instrument: day.instrument, date })
        continue
      }
      if (isMinuteDayIncomplete(day.minutes, expected))
        gaps.push({
          instrument: day.instrument,
          date,
          actual: day.minutes,
          expected,
          missing: Math.max(0, expected - day.minutes),
          first: day.first,
          last: day.last,
        })
    }
    gaps.sort((a, b) => a.actual - b.actual || a.instrument.localeCompare(b.instrument))
    all.push(...gaps)
  }
  return { gaps: all.slice(0, limit), total: all.length, truncated: all.length > limit, halted, scannedDays }
}

// ---------------------------------------------------------------------------- 画像

export type HealthIssueKind = 'bad-row' | 'snapshot' | 'minute-gap' | 'halted'

export type HealthProfile = {
  /** 已存的日 K 覆盖的最早与最晚一天（当地日，含）；没有是 null。 */
  coverage: { from: string; to: string } | null
  /** 覆盖里的交易日数（按交易日历；几段覆盖的并集）。 */
  tradingDays: number
  badRows: number
  snapshotRows: number
  haltedDays: number
  minuteGaps: number
}

const DAY_MS = 86_400_000
const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** 问题汇总成画像：几段覆盖（当地日，含头尾）的并集里有几个交易日，加各类问题的条数。 */
export function healthProfile(
  coverage: readonly { from: string; to: string }[],
  counts: Readonly<Record<HealthIssueKind, number>>,
  calendar = 'cn',
): HealthProfile {
  const days = new Set<number>()
  for (const span of coverage)
    for (let at = dayMs(span.from); at <= dayMs(span.to); at += DAY_MS)
      if (isTradingDay(new Date(at).toISOString().slice(0, 10), calendar)) days.add(at)
  const froms = coverage.map((span) => span.from).sort()
  const tos = coverage.map((span) => span.to).sort()
  return {
    coverage: froms.length ? { from: froms[0], to: tos[tos.length - 1] } : null,
    tradingDays: days.size,
    badRows: counts['bad-row'],
    snapshotRows: counts.snapshot,
    haltedDays: counts.halted,
    minuteGaps: counts['minute-gap'],
  }
}

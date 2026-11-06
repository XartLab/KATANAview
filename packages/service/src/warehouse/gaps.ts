// SPDX-License-Identifier: AGPL-3.0-only
import { OHLCV_INTERVAL_NS, msToNs, type OhlcvSchemaName } from '@katanaview/market/wire'
import { isTradingDay } from '@katanaview/market'
import { utcDays } from './dbn.ts'
import { DEFAULT_SETTLE_MS, mergeIntervals, type Interval, type Series, type Warehouse } from './warehouse.ts'

// 缺口检测（#1623 已定的第 8 条）：按交易日历算「应该有哪些天」，对照仓库里各帧索引记下的覆盖区间，列出没取过的天，交给回补任务。
// - 日历：A 股三所（XSHG、XSHE、BJSE）用 TRADING_CALENDARS.cn（周末加休市日，2015 年起有表，更早的年份按周一至周五）；
//   加密 7×24，每天都应该有。天是 ts_event 的 UTC 日（和仓库的分区同一个口径：A 股北京 09:30–15:00 是 UTC 01:30–07:00，落在同一天，日线的时间是当地交易日的 UTC 零点）。
// - 缺口只看覆盖区间，不看根数：「取过但当天没有数据」（停牌、新股上市前）是一个 0 行的覆盖帧，不是缺口。
// - 根数只做体检（auditRows）：已覆盖的交易日里根数比应有的少，列出来给人看，不自动回补（停牌日、上市首日本来就少，自动补会反复重取）。

const DAY_NS = msToNs(86_400_000)

export type Calendar = 'cn' | '24x7'

const A_SHARE_VENUES = new Set(['XSHG', 'XSHE', 'BJSE'])
export const calendarOfInstrument = (instrument: string): Calendar =>
  A_SHARE_VENUES.has(instrument.slice(instrument.lastIndexOf('.') + 1)) ? 'cn' : '24x7'

/** 一个交易日应有的根数；没有把握的组合（A 股的小时线对不齐整点，开收盘半点）是 undefined，不体检。 */
export function expectedRowsPerDay(schema: OhlcvSchemaName, calendar: Calendar): number | undefined {
  if (schema === 'ohlcv-1d') return 1
  if (calendar === '24x7') return Number(DAY_NS / OHLCV_INTERVAL_NS[schema])
  // A 股连续竞价 09:30–11:30、13:00–15:00 共 240 分钟；秒线同理。小时线不体检。
  return schema === 'ohlcv-1m' ? 240 : schema === 'ohlcv-1s' ? 14_400 : undefined
}

const floorDay = (ns: bigint) => (ns / DAY_NS) * DAY_NS

/** [from, to)（都对齐 UTC 日）里应该有数据的日子，每天一个起点（纳秒）。 */
export function expectedDays(calendar: Calendar, from: bigint, to: bigint): bigint[] {
  const days: bigint[] = []
  for (let day = floorDay(from); day < to; day += DAY_NS) {
    if (calendar === '24x7' || isTradingDay(new Date(Number(day / 1_000_000n)).toISOString().slice(0, 10), 'cn'))
      days.push(day)
  }
  return days
}

export type GapOptions = {
  /** 从哪天起查；不给就从这个序列最早的覆盖区间起（只补用户看过的那一段往后，不凭空往前追）。 */
  from?: bigint
  /** 查到哪天（不含）；不给就是「已经完全定下来的最后一个 UTC 日」的末尾（墙钟减去 settle 再取整到日）。 */
  until?: bigint
  now: () => number
  settleMs?: number
}

function range(coverage: readonly Interval[], options: GapOptions): [bigint, bigint] | null {
  if (!coverage.length && options.from === undefined) return null
  const from = floorDay(options.from ?? coverage[0].from)
  const settle = msToNs(options.settleMs ?? DEFAULT_SETTLE_MS)
  const until = options.until ?? floorDay(msToNs(options.now()) - settle)
  return until > from ? [from, until] : null
}

/** 没取过的应有天，相邻的（中间只隔着不开市的日子）并成一个区间。 */
export async function findGaps(warehouse: Warehouse, series: Series, options: GapOptions): Promise<Interval[]> {
  const coverage = await warehouse.coverage(series)
  const bounds = range(coverage, options)
  if (!bounds) return []
  const calendar = calendarOfInstrument(series.instrument)
  const days = expectedDays(calendar, bounds[0], bounds[1])
  const missing = days.filter((day) => !coverage.some((c) => c.from <= day && c.to >= day + DAY_NS))
  const gaps: Interval[] = []
  for (const day of missing) {
    // 上一个缺的日子到这一个之间还有应有的、已覆盖的日子，就是两个缺口
    const last = gaps[gaps.length - 1]
    const hasCoveredBetween = last !== undefined && days.some((d) => d >= last.to && d < day)
    if (last && !hasCoveredBetween) last.to = day + DAY_NS
    else gaps.push({ from: day, to: day + DAY_NS })
  }
  return mergeIntervals(gaps)
}

export type ShortDay = { day: bigint; have: number; expect: number }

/** 体检：已覆盖的交易日里根数比应有的少的（只报告，不回补）。读的是列式快路径。 */
export async function auditRows(warehouse: Warehouse, series: Series, options: GapOptions): Promise<ShortDay[]> {
  const calendar = calendarOfInstrument(series.instrument)
  const expect = expectedRowsPerDay(series.schema, calendar)
  const coverage = await warehouse.coverage(series)
  const bounds = range(coverage, options)
  if (expect === undefined || !bounds) return []
  const columns = await warehouse.readColumns({ ...series, start: bounds[0], end: bounds[1] })
  const days = utcDays(columns)
  const counts = new Map<number, number>()
  for (const day of days) counts.set(day, (counts.get(day) ?? 0) + 1)
  return expectedDays(calendar, bounds[0], bounds[1])
    .filter((day) => coverage.some((c) => c.from <= day && c.to >= day + DAY_NS))
    .map((day) => ({ day, have: counts.get(Number(day / DAY_NS)) ?? 0, expect }))
    .filter((row) => row.have < row.expect)
}

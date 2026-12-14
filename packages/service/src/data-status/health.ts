// SPDX-License-Identifier: AGPL-3.0-only
import {
  MAX_GAP_ROWS,
  dailyRowChecks,
  haltShape,
  healthProfile,
  isIntradaySnapshot,
  scanMinuteGaps,
  shanghaiNow,
  type DailyHit,
  type HaltShape,
  type HealthIssueKind,
  type HealthProfile,
  type MinuteDayInput,
} from '@katanaview/market/data-health'
import { localClock } from '@katanaview/market/rules'
import { fromFixed, msToNs } from '@katanaview/market/wire/standard/fixed'
import { DAY_NS, calendarOfInstrument, expectedDays } from '../warehouse/calendar.ts'
import { covers, type ListedSeries, type Series, type StoredFrame, type Warehouse } from '../warehouse/warehouse.ts'

// A 股数据体检（#2787，TSP X14 / X15 / X16）：对本地仓库里 A 股的日 K 与分钟 K 跑 packages/market 的判据（data-health.ts），
// 出画像与按类分组的问题清单。只读（决策记录 0046）：不写仓库、不拿锁；「批量重取」在 health-refetch.ts，逐条走数据源重取，不手改值。
// 范围：日历是 A 股（沪、深、北）的 ohlcv-1d 与 ohlcv-1m。别的序列（加密 7×24、小时线）不在这次体检里，回给界面一个数照实写。
// 日期：A 股的日 K 开在 UTC 零点（仓库要求开盘时间对齐周期，0045 第 9 条），当地日与 UTC 日是同一天；分钟按北京时间分日。

const TIME_ZONE = 'Asia/Shanghai'
const DAY_MS = 86_400_000

export type HaltReason = HaltShape | 'zero-activity' | 'snapshot-residue'

export type HealthRow = { open: number; high: number; low: number; close: number; volume: number }

export type HealthIssue = {
  /** kind|schema|instrument|date：重取、勾选都认它。 */
  id: string
  kind: HealthIssueKind
  schema: 'ohlcv-1d' | 'ohlcv-1m'
  instrument: string
  /** 交易所当地日 'YYYY-MM-DD'。 */
  date: string
  source: string | null
  /** 坏行命中的判据。 */
  hits?: DailyHit[]
  /** 仓库里存的那一行（坏行、盘中快照、日 K 的停牌）。 */
  row?: HealthRow
  halt?: HaltReason
  /** 这一行所在帧的取得时间（毫秒）：盘中快照判据用它。 */
  fetchedAt?: number
  minute?: { actual: number; expected: number; missing: number; first: string | null; last: string | null }
}

export type HealthGroup = {
  kind: HealthIssueKind
  /** 一共几条（不受 MAX_GAP_ROWS 限制）。 */
  total: number
  /** 清单只回前 MAX_GAP_ROWS 条；total 比清单长就是截断了。 */
  truncated: boolean
  issues: HealthIssue[]
}

export type DataHealth = {
  at: number
  /** 北京时间的今天（今天的日 K 不查盘中快照，今天的分钟按已开盘分钟折算）。 */
  today: string
  profile: HealthProfile
  /** 体检了几个 A 股序列、跳过几个别的序列。 */
  series: number
  skipped: number
  groups: HealthGroup[]
}

export type HealthFilter = { instrument?: string; from?: string; to?: string }

const KINDS: readonly HealthIssueKind[] = ['bad-row', 'snapshot', 'minute-gap', 'halted']

const dateOfMs = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const issueId = (kind: HealthIssueKind, schema: string, instrument: string, date: string) =>
  `${kind}|${schema}|${instrument}|${date}`

/** 体检的范围：A 股日历的日线与分钟线。 */
export const inHealthScope = (series: Series) =>
  calendarOfInstrument(series.instrument) === 'cn' && (series.schema === 'ohlcv-1d' || series.schema === 'ohlcv-1m')

/** 闭合覆盖裁到过滤的日子里（[from, to] 当地日，含头尾）。 */
function window(filter: HealthFilter): { from: bigint; to: bigint } {
  return {
    from: filter.from ? msToNs(Date.parse(`${filter.from}T00:00:00Z`)) : 0n,
    to: filter.to ? msToNs(Date.parse(`${filter.to}T00:00:00Z`) + DAY_MS) : 2n ** 63n,
  }
}

/** 每行属于哪一帧：同一时间点读出来的是后写的那帧（readColumns 的去重），所以从后往前找第一个覆盖它的。 */
function frameOf(frames: readonly StoredFrame[], ts: bigint): StoredFrame | undefined {
  for (let i = frames.length - 1; i >= 0; i--)
    if (frames[i].coverFrom <= ts && ts < frames[i].coverTo && frames[i].rows > 0) return frames[i]
  return undefined
}

type DailyResult = {
  issues: HealthIssue[]
  /** 日期 → 成交量（给分钟的停牌核对）。 */
  volumes: Map<string, number>
  coverage: { from: string; to: string }[]
}

async function checkDaily(
  warehouse: Warehouse,
  series: ListedSeries,
  today: string,
  filter: HealthFilter,
): Promise<DailyResult> {
  const range = window(filter)
  const intervals = (await warehouse.coverage(series))
    .map((i) => ({ from: i.from > range.from ? i.from : range.from, to: i.to < range.to ? i.to : range.to }))
    .filter((i) => i.to > i.from)
  const out: DailyResult = { issues: [], volumes: new Map(), coverage: [] }
  if (intervals.length === 0) return out
  out.coverage = intervals.map((i) => ({
    from: dateOfMs(Number(i.from / 1_000_000n)),
    to: dateOfMs(Number((i.to - 1n) / 1_000_000n)),
  }))
  const frames = await warehouse.frames(series)
  const source = series.source ?? null
  for (const interval of intervals) {
    const columns = await warehouse.readColumns({ ...series, start: interval.from, end: interval.to })
    for (let r = 0; r < columns.rows; r++) {
      const ts = columns.ts[r]
      const date = dateOfMs(Number(ts / 1_000_000n))
      const row: HealthRow = {
        open: fromFixed(columns.open[r]),
        high: fromFixed(columns.high[r]),
        low: fromFixed(columns.low[r]),
        close: fromFixed(columns.close[r]),
        volume: Number(columns.volume[r]) / 10 ** columns.qtyDecimals[r],
      }
      out.volumes.set(date, row.volume)
      const base = { schema: 'ohlcv-1d' as const, instrument: series.instrument, date, source, row }
      const input = { symbol: series.instrument, date, ...row }
      const hits = dailyRowChecks(input, { calendar: 'cn' })
      if (hits.length > 0) {
        out.issues.push({
          id: issueId('bad-row', base.schema, series.instrument, date),
          kind: 'bad-row',
          ...base,
          hits,
        })
        continue
      }
      const shape = haltShape(input)
      if (shape) {
        out.issues.push({
          id: issueId('halted', base.schema, series.instrument, date),
          kind: 'halted',
          ...base,
          halt: shape,
        })
        continue
      }
      // 盘中快照：今天的还在更新，不查（TSP data_integrity 的判据）；零成交的快照行是停牌残留，不算坏
      const fetchedAt = frameOf(frames, ts)?.fetchedAt
      if (date < today && fetchedAt !== undefined && isIntradaySnapshot(date, fetchedAt)) {
        const residue = row.volume === 0
        const kind = residue ? 'halted' : 'snapshot'
        out.issues.push({
          id: issueId(kind, base.schema, series.instrument, date),
          kind,
          ...base,
          fetchedAt,
          ...(residue ? { halt: 'snapshot-residue' as const } : {}),
        })
      }
    }
  }
  return out
}

/** A 股收盘：北京 15:00，按 UTC 零点开日算是第 7 小时。 */
const SESSION_CLOSE_NS = 7n * 3_600_000_000_000n

/** 分钟线：覆盖里的每个 A 股交易日数一遍（覆盖了却一根都没有的日子记 0 根，TSP 只看分区里出现过的品种，这种会漏）。 */
async function minuteDays(
  warehouse: Warehouse,
  series: ListedSeries,
  today: string,
  dailyVolumes: Map<string, number> | undefined,
  filter: HealthFilter,
): Promise<MinuteDayInput[]> {
  const range = window(filter)
  const coverage = await warehouse.coverage(series)
  if (coverage.length === 0) return []
  const start = coverage[0].from > range.from ? coverage[0].from : range.from
  const lastTo = coverage[coverage.length - 1].to
  const end = lastTo < range.to ? lastTo : range.to
  if (end <= start) return []
  // 只数整天都覆盖了的交易日；今天（覆盖到最后一个闭合帧为止）也数，应有根数按已开盘分钟折算
  const days = expectedDays('cn', (start / DAY_NS) * DAY_NS, end).filter((day) => {
    const date = dateOfMs(Number(day / 1_000_000n))
    if (date > today) return false
    // 历史日要覆盖到收盘（北京 15:00 = UTC 07:00）才数：覆盖停在某个历史日的盘中时，没覆盖的下午不算缺口（#2836 审查）。
    // 只有今天按最后一个闭合帧截断，应有根数按已开盘分钟折算。
    const dayEnd = date < today ? day + SESSION_CLOSE_NS : day + DAY_NS < lastTo ? day + DAY_NS : lastTo
    return day >= start && covers(coverage, day, dayEnd)
  })
  if (days.length === 0) return []
  const columns = await warehouse.readColumns({ ...series, start: days[0], end: days[days.length - 1] + DAY_NS })
  const byDate = new Map<string, { minutes: Set<string>; zero: boolean }>()
  for (let r = 0; r < columns.rows; r++) {
    const { date, clock } = localClock(Number(columns.ts[r] / 1_000_000n), TIME_ZONE)
    let entry = byDate.get(date)
    if (!entry) byDate.set(date, (entry = { minutes: new Set(), zero: true }))
    entry.minutes.add(clock)
    if (columns.volume[r] !== 0n) entry.zero = false
  }
  return days.map((day) => {
    const date = dateOfMs(Number(day / 1_000_000n))
    const entry = byDate.get(date)
    const sorted = entry ? [...entry.minutes].sort() : []
    const volume = dailyVolumes?.get(date)
    return {
      instrument: series.instrument,
      date,
      minutes: sorted.length,
      first: sorted[0] ?? null,
      last: sorted[sorted.length - 1] ?? null,
      // 仓库不存成交额（0045 第 5 条），零成交只看量（TSP 量与额都看）；一根都没有也算整日零成交
      zeroActivity: entry ? entry.zero : true,
      dailyActive: volume === undefined ? null : volume !== 0,
    }
  })
}

function group(kind: HealthIssueKind, issues: HealthIssue[], total = issues.length): HealthGroup {
  const sorted = issues.sort((a, b) => a.date.localeCompare(b.date) || a.instrument.localeCompare(b.instrument))
  return { kind, total, truncated: total > MAX_GAP_ROWS, issues: sorted.slice(0, MAX_GAP_ROWS) }
}

/** 仓库里 A 股序列的体检。filter 收窄到一个品种、一段日子（当地日，含头尾）。 */
export async function readDataHealth(
  warehouse: Warehouse,
  now: () => number,
  filter: HealthFilter = {},
): Promise<DataHealth> {
  const at = now()
  const clock = shanghaiNow(at)
  const today = clock.date
  const listed = await warehouse.list()
  const scoped = listed.filter(
    (series) => inHealthScope(series) && (filter.instrument === undefined || series.instrument === filter.instrument),
  )
  const issues: Record<HealthIssueKind, HealthIssue[]> = { 'bad-row': [], snapshot: [], 'minute-gap': [], halted: [] }
  const coverage: { from: string; to: string }[] = []
  const volumes = new Map<string, Map<string, number>>()
  for (const series of scoped.filter((s) => s.schema === 'ohlcv-1d')) {
    const daily = await checkDaily(warehouse, series, today, filter)
    for (const issue of daily.issues) issues[issue.kind].push(issue)
    coverage.push(...daily.coverage)
    volumes.set(series.instrument, daily.volumes)
  }
  const minuteInputs: MinuteDayInput[] = []
  const sourceOf = new Map<string, string | null>()
  for (const series of scoped.filter((s) => s.schema === 'ohlcv-1m')) {
    sourceOf.set(series.instrument, series.source ?? null)
    minuteInputs.push(...(await minuteDays(warehouse, series, today, volumes.get(series.instrument), filter)))
  }
  const scan = scanMinuteGaps(minuteInputs, { today, now: clock, limit: MAX_GAP_ROWS })
  for (const gap of scan.gaps)
    issues['minute-gap'].push({
      id: issueId('minute-gap', 'ohlcv-1m', gap.instrument, gap.date),
      kind: 'minute-gap',
      schema: 'ohlcv-1m',
      instrument: gap.instrument,
      date: gap.date,
      source: sourceOf.get(gap.instrument) ?? null,
      minute: { actual: gap.actual, expected: gap.expected, missing: gap.missing, first: gap.first, last: gap.last },
    })
  // 分钟判出的停牌：同一天日 K 已经判过停牌的不重复计
  const haltedDays = new Set(issues.halted.map((issue) => `${issue.instrument}|${issue.date}`))
  for (const day of scan.halted)
    if (!haltedDays.has(`${day.instrument}|${day.date}`))
      issues.halted.push({
        id: issueId('halted', 'ohlcv-1m', day.instrument, day.date),
        kind: 'halted',
        schema: 'ohlcv-1m',
        instrument: day.instrument,
        date: day.date,
        source: sourceOf.get(day.instrument) ?? null,
        halt: 'zero-activity',
      })
  const groups = KINDS.map((kind) =>
    kind === 'minute-gap' ? group(kind, issues[kind], scan.total) : group(kind, issues[kind]),
  )
  const counts = Object.fromEntries(groups.map((g) => [g.kind, g.total])) as Record<HealthIssueKind, number>
  return {
    at,
    today,
    profile: healthProfile(coverage, counts),
    series: scoped.length,
    skipped: listed.length - listed.filter(inHealthScope).length,
    groups,
  }
}

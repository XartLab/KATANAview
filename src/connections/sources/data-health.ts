// SPDX-License-Identifier: AGPL-3.0-only
import { parseAshareHistory, type AshareHistory } from './ashare-history'
import type { LockProblem } from '@katanaview/market/wire/trade-archive'
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from '../service/local-service'
import { parseLockProblem } from './data-status'

// A 股数据体检（#2787）：本机服务对本地仓库里 A 股日 K 与分钟 K 跑的判据（packages/service/src/data-status/health.ts，
// 判据本身在 @katanaview/market/data-health）。服务的包不进前端依赖图，响应的形状在这里自己校验，不认的字段当没有、不编。
// 「批量重取」一条一个请求（POST /data-status/health/refetch），界面逐条发、逐条画结果。

export type HealthIssueKind = 'bad-row' | 'snapshot' | 'minute-gap' | 'halted'
export type DailyCheck =
  | 'symbol-missing'
  | 'date-invalid'
  | 'volume-invalid'
  | 'open-invalid'
  | 'high-invalid'
  | 'low-invalid'
  | 'close-invalid'
  | 'non-positive-price'
  | 'high-below'
  | 'low-above'
  | 'date-mismatch'
  | 'amount-invalid'
  | 'non-trading-day'
export type HaltReason = 'zero-price' | 'flat-no-volume' | 'zero-activity' | 'snapshot-residue'

export type HealthIssue = {
  id: string
  kind: HealthIssueKind
  schema: 'ohlcv-1d' | 'ohlcv-1m'
  instrument: string
  /** 交易所当地日 'YYYY-MM-DD'。 */
  date: string
  source: string | null
  hits?: { check: DailyCheck; undetermined: boolean }[]
  row?: { open: number; high: number; low: number; close: number; volume: number }
  halt?: HaltReason
  fetchedAt?: number
  minute?: { actual: number; expected: number; missing: number; first: string | null; last: string | null }
}

export type HealthGroup = { kind: HealthIssueKind; total: number; truncated: boolean; issues: HealthIssue[] }

export type HealthProfile = {
  coverage: { from: string; to: string } | null
  tradingDays: number
  badRows: number
  snapshotRows: number
  haltedDays: number
  minuteGaps: number
}

export type DataHealth =
  | { warehouse: 'none'; at: number }
  | {
      warehouse: 'ready' | 'read-only'
      /** 只读是因为写入锁建不了；没有就是别的进程占着。 */
      lockProblem?: LockProblem
      at: number
      today: string
      profile: HealthProfile
      series: number
      skipped: number
      groups: HealthGroup[]
    }

export type HealthRefetchValue =
  | { result: 'fixed'; rows: number }
  | { result: 'still'; rows: number; issue: HealthIssue }
  | { result: 'empty' }
  | { result: 'failed'; reason: string }

/** error 是服务回的原因码（no_issue、no_source、read_only、busy……）；没连上服务是 'offline'。 */
export type HealthRefetchReply = { ok: true; value: HealthRefetchValue } | { ok: false; error: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const KINDS: ReadonlySet<string> = new Set<HealthIssueKind>(['bad-row', 'snapshot', 'minute-gap', 'halted'])
const HALTS: ReadonlySet<string> = new Set<HaltReason>([
  'zero-price',
  'flat-no-volume',
  'zero-activity',
  'snapshot-residue',
])
const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

export function parseIssue(value: unknown): HealthIssue | null {
  if (!isRecord(value)) return null
  const { id, kind, schema, instrument, date, source, hits, row, halt, fetchedAt, minute } = value
  if (typeof id !== 'string' || typeof kind !== 'string' || !KINDS.has(kind)) return null
  if (schema !== 'ohlcv-1d' && schema !== 'ohlcv-1m') return null
  if (typeof instrument !== 'string' || typeof date !== 'string') return null
  const issue: HealthIssue = { id, kind: kind as HealthIssueKind, schema, instrument, date, source: textOrNull(source) }
  if (Array.isArray(hits))
    issue.hits = hits.flatMap((hit) =>
      isRecord(hit) && typeof hit.check === 'string' && typeof hit.undetermined === 'boolean'
        ? [{ check: hit.check as DailyCheck, undetermined: hit.undetermined }]
        : [],
    )
  if (isRecord(row) && [row.open, row.high, row.low, row.close, row.volume].every(num))
    issue.row = {
      open: row.open as number,
      high: row.high as number,
      low: row.low as number,
      close: row.close as number,
      volume: row.volume as number,
    }
  if (typeof halt === 'string' && HALTS.has(halt)) issue.halt = halt as HaltReason
  if (num(fetchedAt)) issue.fetchedAt = fetchedAt
  if (isRecord(minute) && num(minute.actual) && num(minute.expected) && num(minute.missing))
    issue.minute = {
      actual: minute.actual,
      expected: minute.expected,
      missing: minute.missing,
      first: textOrNull(minute.first),
      last: textOrNull(minute.last),
    }
  return issue
}

function parseProfile(value: unknown): HealthProfile | null {
  if (!isRecord(value)) return null
  const { coverage, tradingDays, badRows, snapshotRows, haltedDays, minuteGaps } = value
  if (![tradingDays, badRows, snapshotRows, haltedDays, minuteGaps].every(num)) return null
  return {
    coverage:
      isRecord(coverage) && typeof coverage.from === 'string' && typeof coverage.to === 'string'
        ? { from: coverage.from, to: coverage.to }
        : null,
    tradingDays: tradingDays as number,
    badRows: badRows as number,
    snapshotRows: snapshotRows as number,
    haltedDays: haltedDays as number,
    minuteGaps: minuteGaps as number,
  }
}

export function parseDataHealth(value: unknown): DataHealth | null {
  if (!isRecord(value) || !num(value.at)) return null
  if (value.warehouse === 'none') return { warehouse: 'none', at: value.at }
  if (value.warehouse !== 'ready' && value.warehouse !== 'read-only') return null
  const profile = parseProfile(value.profile)
  if (!profile || typeof value.today !== 'string' || !Array.isArray(value.groups)) return null
  return {
    warehouse: value.warehouse,
    ...parseLockProblem(value),
    at: value.at,
    today: value.today,
    profile,
    series: num(value.series) ? value.series : 0,
    skipped: num(value.skipped) ? value.skipped : 0,
    groups: value.groups.flatMap((group): HealthGroup[] =>
      isRecord(group) && typeof group.kind === 'string' && KINDS.has(group.kind) && num(group.total)
        ? [
            {
              kind: group.kind as HealthIssueKind,
              total: group.total,
              truncated: group.truncated === true,
              issues: Array.isArray(group.issues) ? group.issues.flatMap((item) => parseIssue(item) ?? []) : [],
            },
          ]
        : [],
    ),
  }
}

function parseRefetch(value: unknown): HealthRefetchValue | null {
  if (!isRecord(value)) return null
  switch (value.result) {
    case 'fixed':
      return num(value.rows) ? { result: 'fixed', rows: value.rows } : null
    case 'still': {
      const issue = parseIssue(value.issue)
      return num(value.rows) && issue ? { result: 'still', rows: value.rows, issue } : null
    }
    case 'empty':
      return { result: 'empty' }
    case 'failed':
      return { result: 'failed', reason: typeof value.reason === 'string' ? value.reason : '' }
    default:
      return null
  }
}

// ---------------------------------------------------------------------------- 覆盖与停更（#2859）
// GET /data-status/health/coverage?instrument=（packages/service/src/data-status/health-coverage.ts，判据在 @katanaview/market/data-coverage）。

export type StaleState = 'stale' | 'delisting' | 'halted' | 'source-same'
export type StaleIssue = {
  id: string
  instrument: string
  name: string | null
  source: string | null
  /** 仓库里最后一根日 K 那天。 */
  latest: string
  behind: number
  state: StaleState
  row: HealthIssue['row'] | null
}

export type LagCheck =
  | { state: 'checked'; source: string; local: string; sourceLatest: string | null; behind: number; from: string }
  | { state: 'no-daily' }
  | { state: 'no-source'; source: string | null }
  | { state: 'failed'; source: string; reason: string }

export type ReportKind = 'q1' | 'h1' | 'q3' | 'annual'
export type FinancialPeriodState = 'present' | 'late' | 'missing' | 'not-due' | 'pre-listing'
export type FinancialPeriod = {
  periodEnd: string
  kind: ReportKind
  due: string
  announceDate: string | null
  state: FinancialPeriodState
}
export type FinancialScan = {
  start: { periodEnd: string; from: 'listing' | 'source' } | null
  periods: FinancialPeriod[]
  latestPeriod: string | null
  counts: Record<FinancialPeriodState, number>
}
export type FinancialCheck =
  | { state: 'checked'; source: string; listedOn: string | null; scan: FinancialScan }
  | { state: 'not-stock' }
  | { state: 'no-source'; source: string | null }
  | { state: 'empty'; source: string }
  | { state: 'failed'; source: string; reason: string }

export type TableCheck = {
  key: string
  /** 这张表自己的参照日与公布时刻（北京时间 'HH:MM'）：龙虎榜 18:00 才出，别的存档表 15:05。 */
  reference: string
  publishedAt: string
  coverage: { from: string; to: string; days: number } | null
  behind: number
  stale: boolean
  missing: { date: string; recoverable: boolean }[]
}

export type CoverageHealth =
  | { warehouse: 'none'; at: number }
  | {
      warehouse: 'ready' | 'read-only'
      at: number
      today: string
      reference: string
      market: { latest: string | null; behind: number; series: number }
      stale: StaleIssue[]
      excluded: StaleIssue[]
      lag: LagCheck | null
      financials: FinancialCheck | null
      tables: { reference: string; keepFrom: string; items: TableCheck[] } | null
    }

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/
const isDay = (value: unknown): value is string => typeof value === 'string' && DATE_TEXT.test(value)
const dayOrNull = (value: unknown) => (isDay(value) ? value : null)
const STALE_STATES: ReadonlySet<string> = new Set<StaleState>(['stale', 'delisting', 'halted', 'source-same'])
const PERIOD_STATES: ReadonlySet<string> = new Set<FinancialPeriodState>([
  'present',
  'late',
  'missing',
  'not-due',
  'pre-listing',
])
const REPORT_KINDS: ReadonlySet<string> = new Set<ReportKind>(['q1', 'h1', 'q3', 'annual'])

function parseRow(row: unknown): HealthIssue['row'] | null {
  return isRecord(row) && [row.open, row.high, row.low, row.close, row.volume].every(num)
    ? {
        open: row.open as number,
        high: row.high as number,
        low: row.low as number,
        close: row.close as number,
        volume: row.volume as number,
      }
    : null
}

function parseStale(value: unknown): StaleIssue | null {
  if (!isRecord(value)) return null
  const { id, instrument, name, source, latest, behind, state, row } = value
  if (typeof id !== 'string' || typeof instrument !== 'string' || !isDay(latest) || !num(behind)) return null
  if (typeof state !== 'string' || !STALE_STATES.has(state)) return null
  return {
    id,
    instrument,
    name: textOrNull(name),
    source: textOrNull(source),
    latest,
    behind,
    state: state as StaleState,
    row: parseRow(row),
  }
}

function parseLag(value: unknown): LagCheck | null {
  if (!isRecord(value)) return null
  switch (value.state) {
    case 'checked':
      return typeof value.source === 'string' && isDay(value.local) && num(value.behind) && isDay(value.from)
        ? {
            state: 'checked',
            source: value.source,
            local: value.local,
            sourceLatest: dayOrNull(value.sourceLatest),
            behind: value.behind,
            from: value.from,
          }
        : null
    case 'no-daily':
      return { state: 'no-daily' }
    case 'no-source':
      return { state: 'no-source', source: textOrNull(value.source) }
    case 'failed':
      return { state: 'failed', source: textOrNull(value.source) ?? '', reason: textOrNull(value.reason) ?? '' }
    default:
      return null
  }
}

function parsePeriod(value: unknown): FinancialPeriod | null {
  if (!isRecord(value)) return null
  const { periodEnd, kind, due, announceDate, state } = value
  if (!isDay(periodEnd) || !isDay(due) || typeof kind !== 'string' || !REPORT_KINDS.has(kind)) return null
  if (typeof state !== 'string' || !PERIOD_STATES.has(state)) return null
  return {
    periodEnd,
    kind: kind as ReportKind,
    due,
    announceDate: dayOrNull(announceDate),
    state: state as FinancialPeriodState,
  }
}

function parseFinancials(value: unknown): FinancialCheck | null {
  if (!isRecord(value)) return null
  const source = textOrNull(value.source)
  switch (value.state) {
    case 'checked': {
      const scan = value.scan
      if (!isRecord(scan) || !Array.isArray(scan.periods) || !isRecord(scan.counts) || source === null) return null
      const raw = scan.counts
      const counts = Object.fromEntries(
        [...PERIOD_STATES].map((state) => [state, num(raw[state]) ? raw[state] : 0]),
      ) as Record<FinancialPeriodState, number>
      const start =
        isRecord(scan.start) &&
        isDay(scan.start.periodEnd) &&
        (scan.start.from === 'listing' || scan.start.from === 'source')
          ? { periodEnd: scan.start.periodEnd, from: scan.start.from as 'listing' | 'source' }
          : null
      return {
        state: 'checked',
        source,
        listedOn: dayOrNull(value.listedOn),
        scan: {
          start,
          periods: scan.periods.flatMap((item) => parsePeriod(item) ?? []),
          latestPeriod: dayOrNull(scan.latestPeriod),
          counts,
        },
      }
    }
    case 'not-stock':
      return { state: 'not-stock' }
    case 'no-source':
      return { state: 'no-source', source }
    case 'empty':
      return source === null ? null : { state: 'empty', source }
    case 'failed':
      return { state: 'failed', source: source ?? '', reason: textOrNull(value.reason) ?? '' }
    default:
      return null
  }
}

function parseTable(value: unknown): TableCheck | null {
  if (!isRecord(value) || typeof value.key !== 'string' || !num(value.behind) || !Array.isArray(value.missing))
    return null
  if (!isDay(value.reference) || typeof value.publishedAt !== 'string' || !/^\d{2}:\d{2}$/.test(value.publishedAt))
    return null
  const { coverage } = value
  return {
    key: value.key,
    reference: value.reference,
    publishedAt: value.publishedAt,
    coverage:
      isRecord(coverage) && isDay(coverage.from) && isDay(coverage.to) && num(coverage.days)
        ? { from: coverage.from, to: coverage.to, days: coverage.days }
        : null,
    behind: value.behind,
    stale: value.stale === true,
    missing: value.missing.flatMap((item) =>
      isRecord(item) && isDay(item.date) ? [{ date: item.date, recoverable: item.recoverable === true }] : [],
    ),
  }
}

export function parseCoverageHealth(value: unknown): CoverageHealth | null {
  if (!isRecord(value) || !num(value.at)) return null
  if (value.warehouse === 'none') return { warehouse: 'none', at: value.at }
  if (value.warehouse !== 'ready' && value.warehouse !== 'read-only') return null
  const { market, tables } = value
  if (!isDay(value.today) || !isDay(value.reference) || !isRecord(market) || !num(market.behind)) return null
  return {
    warehouse: value.warehouse,
    at: value.at,
    today: value.today,
    reference: value.reference,
    market: { latest: dayOrNull(market.latest), behind: market.behind, series: num(market.series) ? market.series : 0 },
    stale: Array.isArray(value.stale) ? value.stale.flatMap((item) => parseStale(item) ?? []) : [],
    excluded: Array.isArray(value.excluded) ? value.excluded.flatMap((item) => parseStale(item) ?? []) : [],
    lag: value.lag === null ? null : parseLag(value.lag),
    financials: value.financials === null ? null : parseFinancials(value.financials),
    tables:
      isRecord(tables) && isDay(tables.reference) && isDay(tables.keepFrom) && Array.isArray(tables.items)
        ? {
            reference: tables.reference,
            keepFrom: tables.keepFrom,
            items: tables.items.flatMap((item) => parseTable(item) ?? []),
          }
        : null,
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createDataHealthClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = await endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。instrument 收窄到一个品种。 */
    async get(filter: { instrument?: string } = {}): Promise<DataHealth | null> {
      const query = filter.instrument ? `?instrument=${encodeURIComponent(filter.instrument)}` : ''
      const res = await call(`/data-status/health${query}`)
      return res?.ok ? parseDataHealth(await res.json().catch(() => null)) : null
    },
    /** 覆盖与停更（#2859）；instrument 给了才查滞后与财务（要问来源）。读不到是 null。 */
    async coverage(filter: { instrument?: string } = {}): Promise<CoverageHealth | null> {
      const query = filter.instrument ? `?instrument=${encodeURIComponent(filter.instrument)}` : ''
      const res = await call(`/data-status/health/coverage${query}`)
      return res?.ok ? parseCoverageHealth(await res.json().catch(() => null)) : null
    },
    /** A 股日 K 补到哪天（#2499）；读不到是 null。 */
    async ashareHistory(): Promise<AshareHistory | null> {
      const res = await call('/ashare/history')
      return res?.ok ? parseAshareHistory(await res.json().catch(() => null)) : null
    },
    /** 按来源重取一条问题的那一天。 */
    async refetch(issue: Pick<HealthIssue, 'kind' | 'instrument' | 'date'>): Promise<HealthRefetchReply> {
      const res = await call('/data-status/health/refetch', {
        method: 'POST',
        body: JSON.stringify({ kind: issue.kind, instrument: issue.instrument, date: issue.date }),
      })
      if (!res) return { ok: false, error: 'offline' }
      const body: unknown = await res.json().catch(() => null)
      if (!res.ok) return { ok: false, error: isRecord(body) && typeof body.error === 'string' ? body.error : 'failed' }
      const value = isRecord(body) ? parseRefetch(body.value) : null
      return value ? { ok: true, value } : { ok: false, error: 'failed' }
    },
  }
}

export const dataHealthClient = createDataHealthClient()

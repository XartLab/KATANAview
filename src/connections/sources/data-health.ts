// SPDX-License-Identifier: AGPL-3.0-only
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from '../service/local-service'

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

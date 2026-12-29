// SPDX-License-Identifier: AGPL-3.0-only
import type { LockProblem } from '@katanaview/market/wire/trade-archive'
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from '../service/local-service'

// 数据状态（#2377）：本机服务里本地仓库每个序列的来源、覆盖、缺口与最近取数（packages/service/src/data-status/，接口形状见 route.ts 的文件头；
// 服务的包不进前端依赖图，响应的形状在这里自己校验，不认的字段当没有、不编）。「重新取」只补现有缺口，结果写进仓库的取数记录。

export type FetchResult = 'rows' | 'confirmed-no-data' | 'source-returned-empty' | 'failed'

export type OutcomeStatus = {
  at: number
  source: string
  result: FetchResult
  /** 结果与原因在 result / rows / reason 里：服务不回成句的文字，界面按语言拼。 */
  from: number
  to: number
  rows?: number
  reason?: string
}

export type GapFetchStatus =
  | { kind: 'hit'; outcome: OutcomeStatus }
  | { kind: 'other-segment'; outcome: OutcomeStatus }
  | { kind: 'none' }

export type GapStatus = {
  from: number
  to: number
  days: number
  /** 缺的交易日按 UTC 月分开数（YYYY-MM → 天数，升序）。 */
  months: { month: string; days: number }[]
  position: 'tail' | 'middle'
  lastFetch: GapFetchStatus
}

export type DatasetLight = 'ok' | 'warn' | 'danger'

export type DatasetStatus = {
  id: string
  schema: string
  instrument: string
  source: string | null
  coverage: { from: number; to: number; segments: number } | null
  gapCount: number
  gapDays: number
  gaps: GapStatus[]
  lastFetch: OutcomeStatus | null
  outcomes: OutcomeStatus[]
  outcomesTotal: number
  light: DatasetLight
}

/** none：服务没有本地仓库（没给数据目录，或打不开）；read-only：别的进程持有写入锁，只能看不能重取。 */
export type WarehouseState = 'ready' | 'read-only' | 'none'

/** lockProblem：只读是因为写入锁建不了；没有就是别的进程占着。 */
export type DataStatus = { warehouse: WarehouseState; lockProblem?: LockProblem; at: number; datasets: DatasetStatus[] }

export type RefetchResult = {
  filled: { segments: number; rows: number }
  empty: { confirmed: number; returnedEmpty: number }
  failed?: string
}

export type RefetchReply =
  | { ok: true; result: RefetchResult; dataset: DatasetStatus }
  /** error 是服务回的原因码（read_only、no_source、no_gap、busy……）；没连上服务是 'offline'。 */
  | { ok: false; error: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const RESULTS: ReadonlySet<string> = new Set<FetchResult>([
  'rows',
  'confirmed-no-data',
  'source-returned-empty',
  'failed',
])

function parseOutcome(value: unknown): OutcomeStatus | null {
  if (!isRecord(value)) return null
  const { at, source, result, from, to, rows, reason } = value
  if (typeof at !== 'number' || typeof source !== 'string' || typeof result !== 'string' || !RESULTS.has(result))
    return null
  if (typeof from !== 'number' || typeof to !== 'number') return null
  return {
    at,
    source,
    result: result as FetchResult,
    from,
    to,
    ...(typeof rows === 'number' ? { rows } : {}),
    ...(typeof reason === 'string' ? { reason } : {}),
  }
}

function parseGap(value: unknown): GapStatus | null {
  if (!isRecord(value)) return null
  const { from, to, days, months, position, lastFetch } = value
  if (typeof from !== 'number' || typeof to !== 'number' || typeof days !== 'number') return null
  if (!Array.isArray(months)) return null
  if (position !== 'tail' && position !== 'middle') return null
  let fetched: GapFetchStatus = { kind: 'none' }
  if (isRecord(lastFetch) && (lastFetch.kind === 'hit' || lastFetch.kind === 'other-segment')) {
    const outcome = parseOutcome(lastFetch.outcome)
    if (outcome) fetched = { kind: lastFetch.kind, outcome }
  }
  return {
    from,
    to,
    days,
    months: months.flatMap((item) =>
      isRecord(item) && typeof item.month === 'string' && typeof item.days === 'number'
        ? [{ month: item.month, days: item.days }]
        : [],
    ),
    position,
    lastFetch: fetched,
  }
}

export function parseDataset(value: unknown): DatasetStatus | null {
  if (!isRecord(value)) return null
  const {
    id,
    schema,
    instrument,
    source,
    coverage,
    gapCount,
    gapDays,
    gaps,
    lastFetch,
    outcomes,
    outcomesTotal,
    light,
  } = value
  if (typeof id !== 'string' || typeof schema !== 'string' || typeof instrument !== 'string') return null
  if (typeof gapCount !== 'number' || typeof gapDays !== 'number') return null
  if (light !== 'ok' && light !== 'warn' && light !== 'danger') return null
  const cover =
    isRecord(coverage) &&
    typeof coverage.from === 'number' &&
    typeof coverage.to === 'number' &&
    typeof coverage.segments === 'number'
      ? { from: coverage.from, to: coverage.to, segments: coverage.segments }
      : null
  const list = Array.isArray(outcomes) ? outcomes.flatMap((item) => parseOutcome(item) ?? []) : []
  return {
    id,
    schema,
    instrument,
    source: typeof source === 'string' ? source : null,
    coverage: cover,
    gapCount,
    gapDays,
    gaps: Array.isArray(gaps) ? gaps.flatMap((gap) => parseGap(gap) ?? []) : [],
    lastFetch: parseOutcome(lastFetch),
    outcomes: list,
    outcomesTotal: typeof outcomesTotal === 'number' ? outcomesTotal : list.length,
    light,
  }
}

/** 服务回的 lockProblem；没有、或不认识的不带。 */
export const parseLockProblem = ({ lockProblem }: Record<string, unknown>): { lockProblem?: LockProblem } =>
  lockProblem === 'no_hard_links' || lockProblem === 'lock_failed' ? { lockProblem } : {}

export function parseDataStatus(value: unknown): DataStatus | null {
  if (!isRecord(value) || typeof value.at !== 'number' || !Array.isArray(value.datasets)) return null
  const warehouse = value.warehouse
  if (warehouse !== 'ready' && warehouse !== 'read-only' && warehouse !== 'none') return null
  return {
    warehouse,
    ...parseLockProblem(value),
    at: value.at,
    datasets: value.datasets.flatMap((item) => parseDataset(item) ?? []),
  }
}

/** 冷却的原因（服务的 exchanges/rate-meter.ts 的 CoolCause）：429、上游拒绝（403）、超时、连不上、别的上游错误。 */
export type CoolCause = 'rate_limited' | 'refused' | 'timeout' | 'network' | 'upstream'

/**
 * 一个限频器（一家上游或一个数据集的请求口）的只读快照（#3002，GET /data-status/rate）。时长都是相对服务读数那一刻的毫秒；
 * etaMs 只算限频与抖动，不含上游回应的时间（下限）。
 */
export type RateLimiter = {
  id: string
  /** 数据源 id（ashare、按配置接的源的 id、sim）。 */
  source: string
  /** 给人看的上游名字（请求口的名字）。 */
  upstream: string
  /** 经这个口取的数据集与 K 线 schema。 */
  datasets: string[]
  /** 每分钟几次；不限是 null。 */
  rpm: number | null
  burst: number
  tokens: number
  queued: number
  inflight: number
  oldestWaitMs: number | null
  etaMs: number
  cooling: { remainingMs: number; cause: CoolCause; reason: string; failures: number } | null
  minute: { sent: number; limited: number; rejected: number; remaining: number | null }
}

export type RateStatus = { at: number; limiters: RateLimiter[] }

const CAUSES: ReadonlySet<string> = new Set<CoolCause>(['rate_limited', 'refused', 'timeout', 'network', 'upstream'])
const count = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

export function parseRateLimiter(value: unknown): RateLimiter | null {
  if (!isRecord(value)) return null
  const { id, source, upstream, datasets, rpm, burst, tokens, queued, inflight, oldestWaitMs, etaMs, cooling, minute } =
    value
  if (typeof id !== 'string' || typeof source !== 'string' || typeof upstream !== 'string') return null
  if (!Array.isArray(datasets) || !datasets.every((item) => typeof item === 'string')) return null
  if (rpm !== null && !count(rpm)) return null
  if (![burst, tokens, queued, inflight, etaMs].every(count)) return null
  // 排着队就一定有最早一条的等待时长，没排队就没有；对不上整条不认。
  if (oldestWaitMs === null ? queued !== 0 : queued === 0 || !count(oldestWaitMs)) return null
  if (!isRecord(minute) || ![minute.sent, minute.limited, minute.rejected].every(count)) return null
  if (minute.remaining !== null && !count(minute.remaining)) return null
  let cool: RateLimiter['cooling'] = null
  if (cooling !== null) {
    if (!isRecord(cooling) || !count(cooling.remainingMs) || !count(cooling.failures)) return null
    if (typeof cooling.cause !== 'string' || !CAUSES.has(cooling.cause) || typeof cooling.reason !== 'string')
      return null
    cool = {
      remainingMs: cooling.remainingMs,
      cause: cooling.cause as CoolCause,
      reason: cooling.reason,
      failures: cooling.failures,
    }
  }
  return {
    id,
    source,
    upstream,
    datasets: datasets as string[],
    rpm: rpm as number | null,
    burst: burst as number,
    tokens: tokens as number,
    queued: queued as number,
    inflight: inflight as number,
    oldestWaitMs: oldestWaitMs as number | null,
    etaMs: etaMs as number,
    cooling: cool,
    minute: {
      sent: minute.sent as number,
      limited: minute.limited as number,
      rejected: minute.rejected as number,
      remaining: minute.remaining as number | null,
    },
  }
}

/** 形状不对的那一个限频器跳过（不编），整体不是 {at, limiters} 是 null。 */
export function parseRateStatus(value: unknown): RateStatus | null {
  if (!isRecord(value) || typeof value.at !== 'number' || !Array.isArray(value.limiters)) return null
  return { at: value.at, limiters: value.limiters.flatMap((item) => parseRateLimiter(item) ?? []) }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createDataStatusClient(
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
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    async get(): Promise<DataStatus | null> {
      const res = await call('/data-status')
      return res?.ok ? parseDataStatus(await res.json().catch(() => null)) : null
    },
    /** 各限频器的快照；读不到（没连服务、服务还没有这个接口）是 null。 */
    async rate(): Promise<RateStatus | null> {
      const res = await call('/data-status/rate')
      return res?.ok ? parseRateStatus(await res.json().catch(() => null)) : null
    },
    /** 把 [from, to)（毫秒）与现有缺口相交的部分重取一遍。 */
    async refetch(input: { schema: string; instrument: string; from: number; to: number }): Promise<RefetchReply> {
      const res = await call('/data-status/refetch', { method: 'POST', body: JSON.stringify(input) })
      if (!res) return { ok: false, error: 'offline' }
      const body: unknown = await res.json().catch(() => null)
      if (!res.ok) return { ok: false, error: isRecord(body) && typeof body.error === 'string' ? body.error : 'failed' }
      const dataset = isRecord(body) ? parseDataset(body.dataset) : null
      const result = isRecord(body) && isRecord(body.result) ? (body.result as RefetchResult) : null
      return dataset && result ? { ok: true, result, dataset } : { ok: false, error: 'failed' }
    },
  }
}

export const dataStatusClient = createDataStatusClient()

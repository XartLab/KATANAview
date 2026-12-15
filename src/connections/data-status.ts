// SPDX-License-Identifier: AGPL-3.0-only
import type { ExtendUnit, RateSnapshot } from '@katanaview/market/dataset-ops'
import { sharedEndpoint } from './builtin-chat'
import type { ServiceEndpoint } from './local-service'

// 数据状态（#2377）：本机服务里本地仓库每个序列的来源、覆盖、缺口与最近取数（packages/service/src/data-status/，接口形状见 route.ts 的文件头；
// 服务的包不进前端依赖图，响应的形状在这里自己校验，不认的字段当没有、不编）。「重新取」只补现有缺口，结果写进仓库的取数记录。
// 数据集操作（#2860，服务的 ops.ts）：立即同步、扩展历史、清除、重算，一次操作一条 NDJSON 流，边取边回进度；限频计数随状态与进度一起回。

export type { RateSnapshot } from '@katanaview/market/dataset-ops'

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
  /** 交易日历：cn 是 A 股（15:30 定版），24x7 是加密；服务没回当 24x7。 */
  calendar: 'cn' | '24x7'
  coverage: { from: number; to: number; segments: number } | null
  /** 存了几行（清除前写明删多少）。 */
  rows: number
  /** 派生数据的编号；空的没有「重算」。 */
  derived: string[]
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

export type DataStatus = {
  warehouse: WarehouseState
  at: number
  datasets: DatasetStatus[]
  /** 来源 → 限频计数（「限速排队」一列）；服务没回的来源没有这一项，界面写「—」。 */
  rates: Record<string, RateSnapshot>
}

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
    rows,
    derived,
    calendar,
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
    calendar: calendar === 'cn' ? 'cn' : '24x7',
    coverage: cover,
    rows: typeof rows === 'number' ? rows : 0,
    derived: Array.isArray(derived) ? derived.filter((item): item is string => typeof item === 'string') : [],
    gapCount,
    gapDays,
    gaps: Array.isArray(gaps) ? gaps.flatMap((gap) => parseGap(gap) ?? []) : [],
    lastFetch: parseOutcome(lastFetch),
    outcomes: list,
    outcomesTotal: typeof outcomesTotal === 'number' ? outcomesTotal : list.length,
    light,
  }
}

const RATE_FIELDS = [
  'at',
  'queuedOps',
  'runningOps',
  'waitingRequests',
  'usedLastMinute',
  'rpm',
  'coolingUntil',
] as const

export function parseRate(value: unknown): RateSnapshot | null {
  if (!isRecord(value) || !RATE_FIELDS.every((key) => typeof value[key] === 'number')) return null
  return Object.fromEntries(RATE_FIELDS.map((key) => [key, value[key]])) as RateSnapshot
}

export function parseDataStatus(value: unknown): DataStatus | null {
  if (!isRecord(value) || typeof value.at !== 'number' || !Array.isArray(value.datasets)) return null
  const warehouse = value.warehouse
  if (warehouse !== 'ready' && warehouse !== 'read-only' && warehouse !== 'none') return null
  const rates: Record<string, RateSnapshot> = {}
  if (isRecord(value.rates))
    for (const [source, rate] of Object.entries(value.rates)) {
      const parsed = parseRate(rate)
      if (parsed) rates[source] = parsed
    }
  return { warehouse, at: value.at, datasets: value.datasets.flatMap((item) => parseDataset(item) ?? []), rates }
}

export type DatasetOp = 'sync' | 'extend' | 'clear' | 'recompute'

export type OpInput = { op: DatasetOp; schema: string; instrument: string; value?: number; unit?: ExtendUnit }

/** 同步与扩展的结果（服务 ops.ts 的 FillResult，同步多了定版日）。 */
export type FillResult = {
  kind: 'sync' | 'extend'
  from: number
  to: number
  chunks: number
  rows: number
  days: number
  confirmed: number
  returnedEmpty: number
  failed?: string
  /** 只有同步有：已定版的最后一天、今天没定版的那一天、本来就是最新的。 */
  final?: string
  pending?: string | null
  upToDate?: boolean
}

export type OpResult =
  | FillResult
  | { kind: 'clear'; rows: number; from: number | null; to: number | null }
  | { kind: 'recompute'; items: { kind: string; rows: number }[] }

/** 一条流里的事件（服务 route.ts 的 /data-status/ops）。 */
export type OpEvent =
  | { type: 'queued'; ahead: number; rate: RateSnapshot | null }
  | { type: 'started'; rate: RateSnapshot | null }
  | { type: 'progress'; done: number; total: number; rows: number; days: number; rate: RateSnapshot | null }
  | { type: 'done'; result: OpResult; dataset: DatasetStatus | null; rate: RateSnapshot | null }
  /** error：开始前回的原因码（read_only、no_source、no_derived、busy……）、流里的 failed / no_coverage，没连上是 offline。 */
  | { type: 'error'; error: string; reason?: string }

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function parseResult(value: unknown): OpResult | null {
  if (!isRecord(value)) return null
  if (value.kind === 'clear' && isNumber(value.rows))
    return {
      kind: 'clear',
      rows: value.rows,
      from: isNumber(value.from) ? value.from : null,
      to: isNumber(value.to) ? value.to : null,
    }
  if (value.kind === 'recompute' && Array.isArray(value.items))
    return {
      kind: 'recompute',
      items: value.items.flatMap((item) =>
        isRecord(item) && typeof item.kind === 'string' && isNumber(item.rows)
          ? [{ kind: item.kind, rows: item.rows }]
          : [],
      ),
    }
  if (value.kind !== 'sync' && value.kind !== 'extend') return null
  const numbers = ['from', 'to', 'chunks', 'rows', 'days', 'confirmed', 'returnedEmpty'] as const
  if (!numbers.every((key) => isNumber(value[key]))) return null
  return {
    kind: value.kind,
    ...(Object.fromEntries(numbers.map((key) => [key, value[key]])) as Record<(typeof numbers)[number], number>),
    ...(typeof value.failed === 'string' ? { failed: value.failed } : {}),
    ...(typeof value.final === 'string' ? { final: value.final } : {}),
    ...(typeof value.pending === 'string' || value.pending === null ? { pending: value.pending } : {}),
    ...(typeof value.upToDate === 'boolean' ? { upToDate: value.upToDate } : {}),
  }
}

/** 流里的一行；认不出的回 null（跳过，不编）。 */
export function parseOpEvent(value: unknown): OpEvent | null {
  if (!isRecord(value)) return null
  const rate = parseRate(value.rate)
  switch (value.type) {
    case 'queued':
      return isNumber(value.ahead) ? { type: 'queued', ahead: value.ahead, rate } : null
    case 'started':
      return { type: 'started', rate }
    case 'progress':
      return isNumber(value.done) && isNumber(value.total) && isNumber(value.rows) && isNumber(value.days)
        ? { type: 'progress', done: value.done, total: value.total, rows: value.rows, days: value.days, rate }
        : null
    case 'done': {
      const result = parseResult(value.result)
      return result ? { type: 'done', result, dataset: parseDataset(value.dataset), rate } : null
    }
    case 'error':
      return typeof value.error === 'string'
        ? { type: 'error', error: value.error, ...(typeof value.reason === 'string' ? { reason: value.reason } : {}) }
        : null
    default:
      return null
  }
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
    /**
     * 做一次数据集操作：事件逐个交给 onEvent，回最后一个事件（done 或 error）。流半路断了（服务停了、网断了）回 error offline。
     * signal 取消就断开连接，服务那边不再往后取。
     */
    async run(input: OpInput, onEvent: (event: OpEvent) => void, signal?: AbortSignal): Promise<OpEvent> {
      const at = await endpoint()
      const offline: OpEvent = { type: 'error', error: 'offline' }
      // 开始前就失败也要发事件：调用方只靠 onEvent 更新状态，不发就一直停在「进行中」
      const fail = () => {
        onEvent(offline)
        return offline
      }
      if (!at) return fail()
      let res: Response
      try {
        res = await fetchImpl(`${at.url}/data-status/ops`, {
          method: 'POST',
          body: JSON.stringify(input),
          headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
          ...(signal ? { signal } : {}),
        })
      } catch {
        return fail()
      }
      if (!res.ok || !res.body) {
        const body: unknown = await res.json().catch(() => null)
        const failed: OpEvent = {
          type: 'error',
          error: isRecord(body) && typeof body.error === 'string' ? body.error : 'failed',
        }
        onEvent(failed)
        return failed
      }
      const seen: { last: OpEvent | null } = { last: null }
      const handle = (line: string) => {
        if (!line.trim()) return
        let value: unknown
        try {
          value = JSON.parse(line)
        } catch {
          return
        }
        const event = parseOpEvent(value)
        if (!event) return
        seen.last = event
        onEvent(event)
      }
      try {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let rest = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          const parts = (rest + value).split('\n')
          rest = parts.pop() ?? ''
          for (const part of parts) handle(part)
        }
        handle(rest)
      } catch {
        // 读到一半断了：下面按没收到结尾处理
      }
      const end = seen.last
      if (end && (end.type === 'done' || end.type === 'error')) return end
      onEvent(offline)
      return offline
    },
  }
}

export const dataStatusClient = createDataStatusClient()

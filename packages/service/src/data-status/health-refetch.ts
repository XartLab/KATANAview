// SPDX-License-Identifier: AGPL-3.0-only
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { classifyEmpty } from '../warehouse/calendar.ts'
import type { Warehouse } from '../warehouse/warehouse.ts'
import { readDataHealth, type HealthIssue } from './health.ts'
import type { DataStatusScope } from './route.ts'

// 体检的「批量重取」（#2787）：界面勾几条，逐条调一次这里——按序列原来的来源把那一天重取一遍，写进仓库（追加一个闭合帧，
// 读时后写的替换先写的，warehouse.put 的 refresh），记进取数记录，再体检那一天，回「好了 / 源给的还是这样 / 源回了空 / 取不到」。
// 跟「重新取缺口」（route.ts 的 refetch）同一个边界（决策记录 0046）：只从数据源重取，不手改值、不留版本。
// 只认体检现在还报着的问题（请求的那条在这一刻的体检里没有就回 409 no_issue），所以接口不能被用来反复重取已经好了的历史；
// 停牌不是坏数据，不能重取（400）。逐条一个请求，进度由界面按条显示（每条的结果回来就画），中途关面板后面的就不发了。

const DAY_MS = 86_400_000

export type HealthRefetchRequest = { kind: 'bad-row' | 'snapshot' | 'minute-gap'; instrument: string; date: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const KINDS = new Set(['bad-row', 'snapshot', 'minute-gap'])

export function parseHealthRefetch(body: unknown): HealthRefetchRequest | null {
  if (!isRecord(body)) return null
  const { kind, instrument, date } = body
  if (typeof kind !== 'string' || !KINDS.has(kind)) return null
  // 品种 id 长度上限 128：同 route.ts 的 parseRefetch（起步值，待定，#2388）
  if (typeof instrument !== 'string' || instrument === '' || instrument.length > 128) return null
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))
    return null
  return { kind: kind as HealthRefetchRequest['kind'], instrument, date }
}

export type HealthRefetchResult =
  /** fixed：重取后体检那一天不再报；still：源给的还是不合判据（issue 是重取后的样子）。 */
  | { result: 'fixed'; rows: number }
  | { result: 'still'; rows: number; issue: HealthIssue }
  /** 源对这一天回了空：没写仓库，问题还在。 */
  | { result: 'empty' }
  | { result: 'failed'; reason: string }

export type HealthRefetchOutcome =
  | { ok: true; value: HealthRefetchResult }
  | { ok: false; status: number; error: 'read_only' | 'unknown_series' | 'no_source' | 'no_issue' | 'busy' }

const running = new WeakMap<Warehouse, Set<string>>()

async function currentIssue(scope: DataStatusScope & { warehouse: Warehouse }, request: HealthRefetchRequest) {
  const health = await readDataHealth(scope.warehouse, scope.now, {
    instrument: request.instrument,
    from: request.date,
    to: request.date,
  })
  return health.groups
    .find((group) => group.kind === request.kind)
    ?.issues.find((issue) => issue.instrument === request.instrument && issue.date === request.date)
}

export async function refetchHealthIssue(
  scope: DataStatusScope & { warehouse: Warehouse },
  request: HealthRefetchRequest,
  signal: AbortSignal,
  log?: (message: string, error?: unknown) => void,
): Promise<HealthRefetchOutcome> {
  const { warehouse } = scope
  if (warehouse.readOnly) return { ok: false, status: 409, error: 'read_only' }
  const schema = request.kind === 'minute-gap' ? 'ohlcv-1m' : 'ohlcv-1d'
  const series = (await warehouse.list()).find((s) => s.schema === schema && s.instrument === request.instrument)
  if (!series) return { ok: false, status: 404, error: 'unknown_series' }
  const source = scope.sourceOf(series)
  if (!source) return { ok: false, status: 409, error: 'no_source' }
  const key = `${schema}|${request.instrument}|${request.date}`
  const busy = running.get(warehouse) ?? new Set<string>()
  running.set(warehouse, busy)
  if (busy.has(key)) return { ok: false, status: 409, error: 'busy' }
  busy.add(key)
  try {
    if (!(await currentIssue(scope, request))) return { ok: false, status: 409, error: 'no_issue' }
    // A 股的日 K 开在 UTC 零点、分钟在同一个 UTC 日里（上海 9:15–15:30 是 UTC 1:15–7:30），所以当地日就是这一个 UTC 日
    const start = Date.parse(`${request.date}T00:00:00Z`)
    const from = msToNs(start)
    const to = msToNs(start + DAY_MS)
    let records
    try {
      records = await source.fetch(series, from, to, signal)
    } catch (error) {
      if (signal.aborted) throw error
      const reason = error instanceof Error ? error.message : String(error)
      log?.(`体检重取失败 ${key}`, error)
      await warehouse.recordFetch(series, { source: source.id, result: 'failed', from, to, reason })
      return { ok: true, value: { result: 'failed', reason } }
    }
    const inDay = records.filter((r) => r.hd.ts_event >= from && r.hd.ts_event < to)
    if (inDay.length === 0) {
      await warehouse.recordFetch(series, {
        source: source.id,
        result: classifyEmpty(series.instrument, from, to),
        from,
        to,
      })
      return { ok: true, value: { result: 'empty' } }
    }
    await warehouse.put({
      schema,
      instrument: series.instrument,
      source: source.id,
      records: inDay,
      from,
      to,
      refresh: true,
    })
    await warehouse.recordFetch(series, { source: source.id, result: 'rows', from, to, rows: inDay.length })
    const after = await currentIssue(scope, request)
    return {
      ok: true,
      value: after ? { result: 'still', rows: inDay.length, issue: after } : { result: 'fixed', rows: inDay.length },
    }
  } finally {
    busy.delete(key)
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
//   GET  /data-status                 {warehouse: 'ready' | 'read-only' | 'none', at, datasets: DatasetStatus[], queues: QueueSnapshot[]}（status.ts）；只读
//                                     queues 是当前主范围里各限频实例的等待请求数；排队记录与数据集分开。
//   POST /data-status/refetch         {schema, instrument, from, to}（毫秒，UTC 日边界）→ {result, dataset}：把这段与现有缺口相交的部分
//                                     按序列原来的来源重取一遍，写进仓库并记进取数记录（refetchRange）；不改已存的值，不做版本（决策记录 0046 的边界不变）
// 重取只认现有缺口：请求的区间与缺口不相交回 409 no_gap，所以接口不能被用来反复重取已经取全的历史。
// 过的关同别的接口：Host、Origin、Bearer token（access.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { OHLCV_INTERVAL_NS } from '@katanaview/market/wire/standard/records'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { refetchRange, type BackfillSource, type RefetchResult } from '../warehouse/backfill.ts'
import { findGaps } from '../warehouse/gaps.ts'
import type { ListedSeries, Warehouse } from '../warehouse/warehouse.ts'
import { datasetStatus, readDataStatus, type DatasetStatus } from './status.ts'

export const DATA_STATUS_PATH = '/data-status'

/** 一个真实队列实例的瞬时只读快照。 */
export type QueueSnapshot = { source: string; scope: string; queued: number }

/** 一个人（范围）看到的仓库与该范围当前的实际请求队列。 */
export type DataStatusScope = {
  warehouse: Warehouse | null
  sourceOf(series: ListedSeries): BackfillSource | undefined
  queues(): QueueSnapshot[]
  now(): number
}

export type DataStatusService = {
  of(principal: Principal): Promise<DataStatusScope | null>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type RefetchRequest = { schema: keyof typeof OHLCV_INTERVAL_NS; instrument: string; from: number; to: number }

const DAY_MS = 86_400_000

/** 请求体：区间要对齐 UTC 日（缺口按 UTC 日算，仓库按 ts_event 的 UTC 日分区），不对齐的回 400，不在服务里偷偷裁。 */
export function parseRefetch(body: unknown): RefetchRequest | null {
  if (!isRecord(body)) return null
  const { schema, instrument, from, to } = body
  if (typeof schema !== 'string' || !(schema in OHLCV_INTERVAL_NS)) return null
  // 品种 id 长度上限 128：没有对内置与已登记品种的最长实际值的统计，起步值，待定（#2388）。
  if (typeof instrument !== 'string' || instrument === '' || instrument.length > 128) return null
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || (to as number) <= (from as number)) return null
  if ((from as number) % DAY_MS !== 0 || (to as number) % DAY_MS !== 0) return null
  return { schema: schema as RefetchRequest['schema'], instrument, from: from as number, to: to as number }
}

export type RefetchOutcome =
  | { ok: true; result: RefetchResult; dataset: DatasetStatus }
  | { ok: false; status: number; error: 'read_only' | 'unknown_series' | 'no_source' | 'no_gap' | 'busy' }

/** 同一个序列同时只重取一次（两个人点了同一个缺口，不发两遍请求）。键里带仓库对象，车道之间不串。 */
const running = new WeakMap<Warehouse, Set<string>>()

export async function refetch(
  scope: DataStatusScope & { warehouse: Warehouse },
  request: RefetchRequest,
  signal: AbortSignal,
  log?: (message: string, error?: unknown) => void,
): Promise<RefetchOutcome> {
  const { warehouse } = scope
  if (warehouse.readOnly) return { ok: false, status: 409, error: 'read_only' }
  const series = (await warehouse.list()).find(
    (item) => item.schema === request.schema && item.instrument === request.instrument,
  )
  if (!series) return { ok: false, status: 404, error: 'unknown_series' }
  const source = scope.sourceOf(series)
  if (!source) return { ok: false, status: 409, error: 'no_source' }
  const key = `${series.schema}|${series.instrument}`
  const busy = running.get(warehouse) ?? new Set<string>()
  running.set(warehouse, busy)
  if (busy.has(key)) return { ok: false, status: 409, error: 'busy' }
  busy.add(key)
  try {
    const from = msToNs(request.from)
    const to = msToNs(request.to)
    const gaps = (await findGaps(warehouse, series, { now: scope.now }))
      .map((gap) => ({ from: gap.from > from ? gap.from : from, to: gap.to < to ? gap.to : to }))
      .filter((gap) => gap.to > gap.from)
    if (gaps.length === 0) return { ok: false, status: 409, error: 'no_gap' }
    const total: RefetchResult = { filled: { segments: 0, rows: 0 }, empty: { confirmed: 0, returnedEmpty: 0 } }
    for (const gap of gaps) {
      const part = await refetchRange(warehouse, source, series, gap, signal, log)
      total.filled.segments += part.filled.segments
      total.filled.rows += part.filled.rows
      total.empty.confirmed += part.empty.confirmed
      total.empty.returnedEmpty += part.empty.returnedEmpty
      if (part.failed !== undefined) {
        total.failed = part.failed
        break
      }
    }
    return { ok: true, result: total, dataset: await datasetStatus(warehouse, series, scope.now) }
  } finally {
    busy.delete(key)
  }
}

/** 不是这一族的路径返回 false（交给别的路由）；是就自己把响应写完。 */
export async function routeDataStatus(
  service: DataStatusService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
  log?: (message: string, error?: unknown) => void,
): Promise<boolean> {
  if (pathname !== DATA_STATUS_PATH && !pathname.startsWith(`${DATA_STATUS_PATH}/`)) return false
  const reply = (status: number, body: unknown) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors,
    })
    response.end(JSON.stringify(body))
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  if (!service) return reply(404, { error: 'not_found' })
  try {
    const scope = await service.of(principal)
    if (pathname === DATA_STATUS_PATH) {
      if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const now = scope?.now ?? Date.now
      const queues = scope?.queues() ?? []
      if (!scope?.warehouse) return reply(200, { warehouse: 'none', at: now(), datasets: [], queues })
      const status = await readDataStatus(scope.warehouse, scope.now)
      return reply(200, { warehouse: scope.warehouse.readOnly ? 'read-only' : 'ready', ...status, queues })
    }
    if (pathname === `${DATA_STATUS_PATH}/refetch`) {
      if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      // 请求体上限 1024 字节：四个字段远用不到，没有实测的请求体大小，起步值，待定（#2388）。
      const input = parseRefetch(await readJson(request, 1024))
      if (!input) return reply(400, { error: 'invalid' })
      if (!scope?.warehouse) return reply(409, { error: 'no_warehouse' })
      // 页面中途断开（关了面板、刷新）就不再往后取
      const controller = new AbortController()
      response.on('close', () => {
        if (!response.writableEnded) controller.abort()
      })
      const done = await refetch({ ...scope, warehouse: scope.warehouse }, input, controller.signal, log)
      return done.ok
        ? reply(200, { result: done.result, dataset: done.dataset })
        : reply(done.status, { error: done.error })
    }
    return reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

/** 主范围用：仓库与来源都是服务里已有的那一份。 */
export function createMainDataStatus(options: {
  warehouse: Promise<Warehouse | null>
  sourceOf: (source: string) => BackfillSource | undefined
  queues: () => QueueSnapshot[]
  /** 其余范围（测试车道）的仓库；正式运行没有。 */
  other?: (principal: Principal) => Promise<DataStatusScope | null>
  now?: () => number
}): DataStatusService {
  const now = options.now ?? (() => Date.now())
  return {
    async of(principal) {
      if (principal !== MAIN_PRINCIPAL) return (await options.other?.(principal)) ?? null
      return {
        warehouse: await options.warehouse,
        sourceOf: (series) => (series.source ? options.sourceOf(series.source) : undefined),
        queues: options.queues,
        now,
      }
    },
  }
}

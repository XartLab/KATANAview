// SPDX-License-Identifier: AGPL-3.0-only
// 数据状态的 HTTP 接口（#2377），只给 ui 角色（agent 角色一律 403：这是界面的事）：
//   GET  /data-status                 {warehouse: 'ready' | 'read-only' | 'none', at, datasets: DatasetStatus[]}（status.ts）；只读
//   POST /data-status/refetch         {schema, instrument, from, to}（毫秒，UTC 日边界）→ {result, dataset}：把这段与现有缺口相交的部分
//                                     按序列原来的来源重取一遍，写进仓库并记进取数记录（refetchRange）；不改已存的值，不做版本（决策记录 0046 的边界不变）
//   POST /data-status/daily/check    {items: [{instrument, source}]}（1–50 只）→ {warehouse, results: DailyStatus[]}：自选的近一年日 K 齐不齐（daily-prepare.ts）；只读
//   POST /data-status/daily/prepare  同上，可带 retry: true（人点了重试，源回过空的段也重取）→ {warehouse, results}：缺的段按品种的来源取回来写进仓库，再看一遍；同一只同时只补一次
//   POST /data-status/ops             {op: 'sync' | 'extend' | 'clear' | 'recompute', schema, instrument, value?, unit?}（#2860，ops.ts）→
//                                     application/x-ndjson，一行一个事件：queued {ahead, rate}、started、progress {done, total, rows, days, rate}、
//                                     done {result, dataset（清除后是 null）, rate} 或 error {error, reason?}；开始前就不能做的（只读、没有来源、没有派生数据、
//                                     这个序列正忙）回普通的 JSON 4xx。同一个来源的操作排一条队（与「重新取」共用），取数先过这个来源的令牌桶
//   GET /data-status 另回 rates: {来源: RateSnapshot}（排队、近 1 分钟用量 / 上限、冷却到几点），「限速排队」一列用
// 重取只认现有缺口：请求的区间与缺口不相交回 409 no_gap，所以接口不能被用来反复重取已经取全的历史。
// 过的关同别的接口：Host、Origin、Bearer token（access.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { OHLCV_INTERVAL_NS } from '@katanaview/market/wire/standard/records'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { refetchRange, type BackfillSource, type RefetchResult } from '../warehouse/backfill.ts'
import { findGaps } from '../warehouse/gaps.ts'
import type { ListedSeries, Series, Warehouse } from '../warehouse/warehouse.ts'
import { EXTEND_MAX, validExtend, type ExtendUnit } from '@katanaview/market/dataset-ops'
import { boardOf, clearSeries, extendSeries, recomputeSeries, syncSeries, type Derived } from './ops.ts'
import { datasetStatus, readDataStatus, type DatasetStatus } from './status.ts'
import { checkDaily, parseDailyItems, parseDailyRetry, prepareDaily } from './daily-prepare.ts'

export const DATA_STATUS_PATH = '/data-status'

/** 一个人（范围）看到的仓库：测试车道各有一份自己的，正式运行只有主范围的那一份。 */
export type DataStatusScope = {
  /** 打不开或没有数据目录是 null。 */
  warehouse: Warehouse | null
  /** 这个序列原来的来源（没有或没连上是 undefined）。 */
  sourceOf(series: ListedSeries): BackfillSource | undefined
  /** 按来源 id 取数据源：自选补日 K 时品种还不在仓库里，没有序列可问（没给就是都不能补）。 */
  sourceById?(source: string): BackfillSource | undefined
  /** 这个序列的派生数据（#2860 的「重算」）；不给就是都没有。 */
  derivedOf?(series: ListedSeries): readonly Derived[]
  /** 清除了一个序列之后（丢掉图表的内存热缓存，免得还画着删掉的数）。 */
  onCleared?(series: Series): void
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
  const original = scope.sourceOf(series)
  if (!original) return { ok: false, status: 409, error: 'no_source' }
  const key = `${series.schema}|${series.instrument}`
  const busy = busyOf(warehouse)
  if (busy.has(key)) return { ok: false, status: 409, error: 'busy' }
  busy.add(key)
  // 与数据集操作共用这个来源的队列与令牌桶（#2860）
  const gate = boardOf(warehouse).gate(original.id)
  const source = gate.wrap(original)
  try {
    return await gate.enqueue(() => refetchGaps(scope, warehouse, series, source, request, signal, log), signal)
  } finally {
    busy.delete(key)
  }
}

async function refetchGaps(
  scope: DataStatusScope,
  warehouse: Warehouse,
  series: ListedSeries,
  source: BackfillSource,
  request: RefetchRequest,
  signal: AbortSignal,
  log?: (message: string, error?: unknown) => void,
): Promise<RefetchOutcome> {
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
  return { ok: true, result: total, dataset: await datasetStatus(warehouse, series, scope.now, scope.derivedOf) }
}

const busyOf = (warehouse: Warehouse) => {
  const found = running.get(warehouse) ?? new Set<string>()
  running.set(warehouse, found)
  return found
}

export type OpRequest =
  | { op: 'sync' | 'clear' | 'recompute'; schema: RefetchRequest['schema']; instrument: string }
  | { op: 'extend'; schema: RefetchRequest['schema']; instrument: string; value: number; unit: ExtendUnit }

const OPS = new Set(['sync', 'extend', 'clear', 'recompute'])

/** 数据集操作的请求体：扩展历史要带跨度（月 1–36、年 1–10，EXTEND_MAX）。 */
export function parseOp(body: unknown): OpRequest | null {
  if (!isRecord(body)) return null
  const { op, schema, instrument, value, unit } = body
  if (typeof op !== 'string' || !OPS.has(op)) return null
  if (typeof schema !== 'string' || !(schema in OHLCV_INTERVAL_NS)) return null
  // 品种 id 长度上限 128：同 parseRefetch（起步值，待定，#2388）
  if (typeof instrument !== 'string' || instrument === '' || instrument.length > 128) return null
  const base = { schema: schema as RefetchRequest['schema'], instrument }
  if (op !== 'extend') return { op: op as 'sync' | 'clear' | 'recompute', ...base }
  if (typeof unit !== 'string' || !(unit in EXTEND_MAX) || typeof value !== 'number') return null
  if (!validExtend(value, unit as ExtendUnit)) return null
  return { op, ...base, value, unit: unit as ExtendUnit }
}

/** 数据集操作的路由：先查能不能做（不能就回 JSON 4xx），能做就开一条 NDJSON 流，一行一个事件，做完关掉。 */
async function routeOp(
  scope: DataStatusScope | null,
  input: OpRequest,
  response: ServerResponse,
  reply: (status: number, body: unknown) => boolean,
  cors: Record<string, string>,
  log?: (message: string, error?: unknown) => void,
): Promise<boolean> {
  const warehouse = scope?.warehouse
  if (!scope || !warehouse) return reply(409, { error: 'no_warehouse' })
  if (warehouse.readOnly) return reply(409, { error: 'read_only' })
  const series = (await warehouse.list()).find(
    (item) => item.schema === input.schema && item.instrument === input.instrument,
  )
  if (!series) return reply(404, { error: 'unknown_series' })
  const original = scope.sourceOf(series)
  if ((input.op === 'sync' || input.op === 'extend') && !original) return reply(409, { error: 'no_source' })
  const derived = scope.derivedOf?.(series) ?? []
  if (input.op === 'recompute' && derived.length === 0) return reply(409, { error: 'no_derived' })
  const key = `${series.schema}|${series.instrument}`
  const busy = busyOf(warehouse)
  if (busy.has(key)) return reply(409, { error: 'busy' })
  busy.add(key)
  // 清除与重算不向来源要数，也排进同一个来源的队：不跟正在往这个序列里写的同步、扩展交错
  const gate = boardOf(warehouse).gate(original?.id ?? series.source ?? '')
  const source = original ? gate.wrap(original) : undefined
  const controller = new AbortController()
  response.on('close', () => {
    if (!response.writableEnded) controller.abort()
  })
  response.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-store',
    ...cors,
  })
  const send = (event: Record<string, unknown>) => {
    if (!response.writableEnded && !response.destroyed) response.write(`${JSON.stringify(event)}\n`)
  }
  const { signal } = controller
  try {
    const result = await gate.enqueue(
      async () => {
        send({ type: 'started', rate: gate.snapshot() })
        const progress = (step: { done: number; total: number; rows: number; days: number }) =>
          send({ type: 'progress', ...step, rate: gate.snapshot() })
        switch (input.op) {
          case 'sync':
            return syncSeries(warehouse, source!, series, scope.now(), signal, progress, log)
          case 'extend':
            return extendSeries(warehouse, source!, series, input, signal, progress, log)
          case 'clear': {
            const cleared = await clearSeries(warehouse, series)
            if (cleared) scope.onCleared?.(series)
            return cleared
          }
          case 'recompute':
            return recomputeSeries(derived, signal)
        }
      },
      signal,
      (ahead) => {
        if (ahead > 0) send({ type: 'queued', ahead, rate: gate.snapshot() })
      },
    )
    if (!result) send({ type: 'error', error: 'no_coverage' })
    else
      send({
        type: 'done',
        result,
        dataset: input.op === 'clear' ? null : await datasetStatus(warehouse, series, scope.now, scope.derivedOf),
        rate: gate.snapshot(),
      })
  } catch (error) {
    if (!signal.aborted) {
      log?.(`数据集操作 ${input.op} ${key} 失败`, error)
      send({ type: 'error', error: 'failed', reason: error instanceof Error ? error.message : String(error) })
    }
  } finally {
    busy.delete(key)
    response.end()
  }
  return true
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
      if (!scope?.warehouse) return reply(200, { warehouse: 'none', at: now(), datasets: [] })
      const status = await readDataStatus(scope.warehouse, scope.now, scope.derivedOf)
      const rates = boardOf(scope.warehouse).rates(new Set(status.datasets.flatMap((item) => item.source ?? [])))
      return reply(200, { warehouse: scope.warehouse.readOnly ? 'read-only' : 'ready', ...status, rates })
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
    if (pathname === `${DATA_STATUS_PATH}/ops`) {
      if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      // 请求体上限 1024 字节：同 /refetch（五个字段远用不到，起步值，待定，#2388）
      const input = parseOp(await readJson(request, 1024))
      if (!input) return reply(400, { error: 'invalid' })
      return routeOp(scope, input, response, reply, cors, log)
    }
    if (pathname === `${DATA_STATUS_PATH}/daily/check` || pathname === `${DATA_STATUS_PATH}/daily/prepare`) {
      if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      // 请求体上限 16 KiB：50 只 × 每只最多约 200 字节（品种 128 + 来源 64 + 键名与引号）≈ 10 KiB，取整到 16 KiB（推导）
      const body = await readJson(request, 16 * 1024)
      const items = parseDailyItems(body)
      if (!items) return reply(400, { error: 'invalid' })
      if (!scope?.warehouse) return reply(200, { warehouse: 'none', results: [] })
      const daily = { warehouse: scope.warehouse, sourceById: scope.sourceById, now: scope.now }
      const results = pathname.endsWith('/check')
        ? await checkDaily(daily, items)
        : await prepareDaily(daily, items, log, parseDailyRetry(body))
      return reply(200, { warehouse: scope.warehouse.readOnly ? 'read-only' : 'ready', results })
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
  /** 清除了一个序列之后（主范围：丢掉图表的内存热缓存）。 */
  onCleared?: (series: Series) => void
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
        sourceById: options.sourceOf,
        ...(options.onCleared ? { onCleared: options.onCleared } : {}),
        now,
      }
    },
  }
}

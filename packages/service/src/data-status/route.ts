// SPDX-License-Identifier: AGPL-3.0-only
// 数据状态的 HTTP 接口（#2377），只给 ui 角色（agent 角色一律 403：这是界面的事）：
//   GET  /data-status                 {warehouse: 'ready' | 'read-only' | 'none', at, datasets: DatasetStatus[]}（status.ts）；只读
//   POST /data-status/refetch         {schema, instrument, from, to}（毫秒，UTC 日边界）→ {result, dataset}：把这段与现有缺口相交的部分
//                                     按序列原来的来源重取一遍，写进仓库并记进取数记录（refetchRange）；不改已存的值，不做版本（决策记录 0046 的边界不变）
//   POST /data-status/daily/check    {items: [{instrument, source}]}（1–50 只）→ {warehouse, results: DailyStatus[]}：自选的近一年日 K 齐不齐（daily-prepare.ts）；只读
//   GET  /data-status/rate           {at, limiters: LimiterSnapshot[]}（exchanges/rate-meter.ts）：各数据源请求口的限频快照——rpm、桶里几个、排队数、
//                                     最早一个等了多久、预计还要多久、冷却（剩多久、原因）、最近一分钟发出 / 被限；只读，「限速排队」一列按它显示（#3002）
//   POST /data-status/trades/window  {instrument, start, end} → {trades, coverage} | null：原存档闭区间逐笔，只读，不触发补录
//   POST /data-status/trades/before  {items: [{instrument, at}]}（1–50 个）→ {results}：逐笔存档里每个时刻之前 5 秒内最近一笔成交价（trade-price.ts）；只读
//   POST /data-status/daily/prepare  同上，可带 retry: true（人点了重试，源回过空的段也重取）→ {warehouse, results}：缺的段按品种的来源取回来写进仓库，再看一遍；同一只同时只补一次
// 重取只认现有缺口：请求的区间与缺口不相交回 409 no_gap，所以接口不能被用来反复重取已经取全的历史。
// 过的关同别的接口：Host、Origin、Bearer token（access.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { OHLCV_INTERVAL_NS } from '@katanaview/market/wire/standard/records'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { refetchRange, type BackfillSource, type RefetchResult } from '../warehouse/backfill.ts'
import { findGaps } from '../warehouse/gaps.ts'
import { TradeWindowLimit, TRADE_WINDOW_MAX_ROWS, type TradeArchive } from '../warehouse/trade-archive.ts'
import type { ListedSeries, Warehouse } from '../warehouse/warehouse.ts'
import { datasetStatus, readDataStatus, warehouseState, type DatasetStatus } from './status.ts'
import { parsePriorItems, parseTradeWindow, priorTrades } from './trade-price.ts'
import { checkDaily, parseDailyItems, parseDailyRetry, prepareDaily } from './daily-prepare.ts'
import type { LimiterSnapshot } from '../exchanges/rate-meter.ts'

export const DATA_STATUS_PATH = '/data-status'

/** 一个人（范围）看到的仓库：测试车道各有一份自己的，正式运行只有主范围的那一份。 */
export type DataStatusScope = {
  /** 打不开或没有数据目录是 null。 */
  warehouse: Warehouse | null
  /** 这个序列原来的来源（没有或没连上是 undefined）。 */
  sourceOf(series: ListedSeries): BackfillSource | undefined
  /** 按来源 id 取数据源：自选补日 K 时品种还不在仓库里，没有序列可问（没给就是都不能补）。 */
  sourceById?(source: string): BackfillSource | undefined
  /** 各数据源请求口的限频快照（#3002）；没给是没有登记的限频器（空表）。 */
  rate?(): LimiterSnapshot[]
  /** 逐笔成交存档：查此前一笔成交价或一段逐笔；没有数据目录是 undefined。 */
  trades?: Pick<TradeArchive, 'trades'> & Partial<Pick<TradeArchive, 'window'>>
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
      if (!scope?.warehouse) return reply(200, { warehouse: 'none', at: now(), datasets: [] })
      const status = await readDataStatus(scope.warehouse, scope.now)
      return reply(200, { ...warehouseState(scope.warehouse), ...status })
    }
    if (pathname === `${DATA_STATUS_PATH}/rate`) {
      if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      return reply(200, { at: (scope?.now ?? Date.now)(), limiters: scope?.rate?.() ?? [] })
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
    if (pathname === `${DATA_STATUS_PATH}/trades/window`) {
      if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const query = parseTradeWindow(await readJson(request, 1024))
      if (!query) return reply(400, { error: 'invalid' })
      if (!scope?.trades?.window) return reply(200, null)
      const result = await scope.trades.window(query.instrument, query.start, query.end)
      if (result && result.trades.length > TRADE_WINDOW_MAX_ROWS) throw new TradeWindowLimit()
      return reply(200, result)
    }
    if (pathname === `${DATA_STATUS_PATH}/trades/before`) {
      if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      // 请求体上限 16 KiB：50 个 × 每个约 200 字节，同 daily/check。
      const items = parsePriorItems(await readJson(request, 16 * 1024))
      if (!items) return reply(400, { error: 'invalid' })
      if (!scope?.trades) return reply(200, { results: items.map((item) => ({ ...item, price: null, time: null })) })
      return reply(200, { results: await priorTrades(scope.trades, items) })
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
      return reply(200, { ...warehouseState(scope.warehouse), results })
    }
    return reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof TradeWindowLimit) return reply(413, { error: 'too_many_trades' })
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

/** 主范围用：仓库与来源都是服务里已有的那一份。 */
export function createMainDataStatus(options: {
  warehouse: Promise<Warehouse | null>
  sourceOf: (source: string) => BackfillSource | undefined
  trades?: Pick<TradeArchive, 'trades'> & Partial<Pick<TradeArchive, 'window'>>
  /** 其余范围（测试车道）的仓库；正式运行没有。 */
  other?: (principal: Principal) => Promise<DataStatusScope | null>
  /** 主范围的数据源请求口的限频快照（A 股公开数据、按配置接的源，#3002）。 */
  rate?: () => LimiterSnapshot[]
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
        ...(options.rate ? { rate: options.rate } : {}),
        ...(options.trades ? { trades: options.trades } : {}),
        now,
      }
    },
  }
}

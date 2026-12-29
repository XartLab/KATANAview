// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道（#324，只在开发 / 测试入口里有）：一个服务进程跑完整个浏览器测试，用例并行互不干扰——每个用例一条车道，
// 有自己的 token、自己手动拨的时钟、自己的回放登记；用车道的 token 换的票据、开的连接，数据源都用这条车道的时钟。
// 控制接口只有一个管理 token 的人够得着（由 playwright.config.ts 随机生成，经环境变量交给服务与测试进程），不是运行的 token：
//   POST   /__test/lanes              {now?, barsOnly?, fullMarket?}   新建车道（fullMarket：模拟 A 股用 Rust 的模拟全市场，不用写死的几只；barsOnly：模拟行情只给 K 线，能力声明如实写缺逐笔与盘口，#970），回 { lane, token, agentToken }；agentToken 是 agent 角色的凭据（0029 第 3 节，只有这里造得出）
//   POST   /__test/lanes/<lane>/clock {now}    设车道时间；等这条车道上所有连接的出站帧都写出去才回
//   POST   /__test/lanes/<lane>/dataset-fault {code, text}  让这条车道的模拟数据集取不到（code 是线上的原因码，如 format_changed）；不带 code 恢复（决策记录 0037 的浏览器测试用）
//   POST   /__test/lanes/<lane>/quote-time {at}  模拟 A 股的行情时刻停在 at（价照走），造「数据源给的是旧报价」；null 恢复（#2453）
//   POST   /__test/lanes/<lane>/backfill-report {filled, skipped}  这条车道的收件箱收到一次仓库回补的结果（filled: 补了几段、每段几行；skipped: 跳过几个序列）
//   POST   /__test/lanes/<lane>/rate-limit {requests, gapMs, latencyMs, fail?, coolMs?}  往这条车道的限频夹具里压一串请求（lane-rate-limit.ts，#3002）
//   POST   /__test/lanes/<lane>/dataset-override {dataset, params, rows}  这条车道的模拟数据集按这个参数取时回这几行（rows 为 null 撤掉）：
//          A 股异动规则（#3038）的浏览器测试用它让板块成分的涨跌幅、封板盘口随时间变（模拟源的这两张表一天里不变；封板盘口要 data-engine 的原生模块）
//   DELETE /__test/lanes/<lane>                清理：关掉这条车道上的连接
//   POST   /__test/lanes/<lane>/packs {dir}    把行情运行器装到本车道，DELETE 同路径加 /<id> 卸载
//   POST   /__test/packs {dir}                  把一个扩展包目录装进登记表（权限照清单确认，#2061 的浏览器测试装夹具包），回 { id }；dir 不合格回 400 与原因
//   DELETE /__test/packs/<id>                   卸载
// 管理接口要求 Host 是 127.0.0.1:端口、没有 Origin（页面里的脚本带着 Origin，够不着），再验管理 token。

import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Venue } from '@katanaview/execution/venues'
import { REASON_CODES, type ReasonCode } from '@katanaview/market/wire/protocol'
import { type EngineHost } from '@katanaview/market/wire/engine'
import { generateToken, MAIN_PRINCIPAL, type Principal } from '../access.ts'
import type { PackRegistry } from '../packs/types.ts'
import type { DevExtension } from '../server.ts'
import { adapterSet, createScope, type SourceAdapter, type SourceHub, type SourceScope } from '../sources.ts'
import { backfillInbox } from '../inbox/backfill.ts'
import type { InboxService } from '../inbox/route.ts'
import type { TasksService } from '../tasks/route.ts'
import type { McpService } from '../mcp/service.ts'
import type { PageCallsService } from '../page-calls/queue.ts'
import { createTrading } from '../trading/ops.ts'
import type { HealthScope } from '../data-status/health-coverage.ts'
import { createLaneSources } from './lane-sources.ts'
import { createLaneDataStatus, type DataStatusFixture } from './lane-data-status.ts'
import { createLaneHealth, parseHealthFixture, seedDataHealth, type LaneHealth } from './lane-data-health.ts'
import { createLaneRateLimits, parseRateLimitFixture } from './lane-rate-limit.ts'
import { createCnWatchService, type CnWatchService } from '../watch/cn-watch.ts'
import type { createCnWatchHub } from '../watch/cn-watch-route.ts'
import { createCnWatchStore } from '../watch/cn-watch-store.ts'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { createSeriesStore, withDaySeries } from '../exchanges/ashare/day-series.ts'
import { createIntradayStore, withIntradaySeries } from '../exchanges/ashare/intraday-series.ts'
import { createAshareUniverse } from './sim-ashare-universe.ts'
import { simAdapter, SIM_SOURCE_ID, type SimFault } from './sim-source.ts'
import { createManualClock, type ManualClock } from './manual-clock.ts'

type TrackedConnection = { settled(): Promise<void>; shutdown(): void }

type Lane = {
  id: string
  token: string
  agentToken: string
  clock: ManualClock
  scope: SourceScope
  sources: ReturnType<typeof createLaneSources>
  connections: Set<TrackedConnection>
  /** 模拟数据集现在取不取得到（POST /__test/lanes/<lane>/dataset-fault 改）。 */
  fault: SimFault
  /** A 股异动事件源（#2236）：用这条车道的时钟与收件箱；没有收件箱的车道没有。 */
  watch: CnWatchService | null
  /** 换掉的模拟数据集（POST /__test/lanes/<lane>/dataset-override）：数据集与参数 → 行。 */
  overrides: Map<string, DatasetRow[]>
}

/** 数据集加参数的键：参数按名字排好，跟服务取数时写的参数对得上就命中。 */
const overrideKey = (dataset: string, params: Record<string, unknown>) =>
  `${dataset}|${JSON.stringify(
    Object.keys(params)
      .sort()
      .map((key) => [key, params[key]]),
  )}`

/** 包一层：命中的数据集回换上的行，别的照原样取。 */
function withOverrides(adapter: SourceAdapter, overrides: ReadonlyMap<string, DatasetRow[]>): SourceAdapter {
  return {
    info: () => adapter.info(),
    open(clock) {
      const source = adapter.open(clock)
      const query = source.query
      if (!query) return source
      return {
        ...source,
        query: async (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => {
          const rows = overrides.get(overrideKey(dataset, params))
          if (!rows) return query.call(source, dataset, params, signal)
          const now = clock.now()
          return { dataset, asOf: now, availableAt: now, source: { provider: 'sim', fallback: false }, rows }
        },
      }
    },
  }
}

/**
 * 车道里的交易模块：每条车道一个内存库实例（用例之间互不影响）；decorateVenue 给测试装间谍。
 * 给了 dataDir，车道的库落在这个目录下（<车道号>.sqlite）：进程内的测试用它验证「关掉再起，状态还在」「库坏了」；车道号从 lane-1 数起，所以同一个目录里第二轮的 lane-1 接着第一轮的库。
 */
export type LaneTrading = {
  dataDir?: string
  replayVenues: readonly string[]
  paperVenues?: readonly string[]
  decorateVenue?: (venue: Venue) => Venue
}

export type Lanes = DevExtension &
  SourceHub & {
    count(): number
    /** 这条车道的本地仓库（#2377）：数据状态接口读它；没有这条车道是 null。 */
    dataStatusOf(principal: Principal): Promise<HealthScope | null>
  }

function parseFixture(body: Record<string, unknown> | null): DataStatusFixture | null {
  if (body === null) return null
  const { schema, instrument, from, to, gapFrom, gapTo } = body
  const numbers = [from, to, gapFrom, gapTo]
  if (schema !== 'ohlcv-1d' || typeof instrument !== 'string' || instrument === '') return null
  if (!numbers.every((value) => typeof value === 'number' && Number.isSafeInteger(value))) return null
  return { schema, instrument, from, to, gapFrom, gapTo } as DataStatusFixture
}

const isReasonCode = (value: unknown): value is ReasonCode => REASON_CODES.some((code) => code === value)
const digest = (value: string) => createHash('sha256').update(value).digest()
const MAX_BODY = 1024
/** 换数据集的请求体可以大一些：几十行的板块成分或封板盘口。 */
const MAX_OVERRIDE_BODY = 256 * 1024

async function readJson(request: IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > limit) return null
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function reply(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

export function createLanes({
  adapters,
  reserved = [],
  main,
  adminToken,
  trading,
  engine,
  engineOff,
  inbox,
  cnWatch,
  tasks,
  pageCalls,
  mcp,
  packs: widgetPacks,
}: {
  adapters: readonly SourceAdapter[]
  /** 未启用的内置源也要保留标识。 */
  reserved?: readonly string[]
  /** 外部引擎的桥：车道共用服务的那一个（引擎在服务外面，不按车道分）。 */
  engine?: EngineHost
  engineOff?: string
  /** 收件箱：车道各有一份内存库；测试用 backfill-report 接口让「回补有结果」这件事发生一次（走的是真路径：回补报告 → 条目 → 库 → 接口）。 */
  inbox?: InboxService
  /** A 股异动规则（#3038）：每条车道的异动源登记在这里（规则接口按车道的 token 找到它），删车道时撤。 */
  cnWatch?: ReturnType<typeof createCnWatchHub>
  /** 无人值守任务：每条车道用自己的手动时钟调度（setTime 拨到点，任务就触发）；回补报告也触发事件任务。 */
  tasks?: TasksService
  /** 页面待执行队列与 MCP 令牌：每条车道各一份，车道没了就清掉。 */
  pageCalls?: PageCallsService
  mcp?: McpService
  /** 扩展包登记表：给了就有 /__test/packs（装、卸夹具包）。 */
  packs?: PackRegistry
  /** 不给车道就没有交易模块。 */
  trading?: LaneTrading
  /** 不带车道的 token（运行的 token）看到的范围：开发时手动用服务，用墙钟。 */
  main: SourceScope
  adminToken: string
}): Lanes {
  if (adminToken.length < 32) throw new Error('管理 token 太短（至少 32 个字符）')
  const admin = digest(adminToken)
  const lanes = new Map<string, Lane>()
  const laneData = createLaneDataStatus()
  const laneRates = createLaneRateLimits()
  const simFeedOf = (lane: Lane) => lane.scope.resolve(SIM_SOURCE_ID, lane.scope.clock)?.feed
  /** 每条车道的体检来源（#2859：目录盖过简称与上市日、每日存档），删车道时一起删。 */
  const laneHealth = new Map<string, LaneHealth>()
  const healthOf = (lane: Lane) => {
    let found = laneHealth.get(lane.id)
    if (!found) laneHealth.set(lane.id, (found = createLaneHealth(SIM_SOURCE_ID)))
    return found
  }
  const byToken = new Map<string, { lane: Lane; role: 'ui' | 'agent' }>()
  let counter = 0

  function create(now: number, barsOnly: boolean, fullMarket: boolean): Lane {
    const id = `lane-${++counter}`
    const clock = createManualClock(now)
    const connections = new Set<TrackedConnection>()
    const fault: SimFault = { reason: null }
    const sources = createLaneSources([...reserved, ...adapters.map((adapter) => adapter.info().id)], clock)
    const overrides = new Map<string, DatasetRow[]>()
    const scope: SourceScope = {
      ...(engineOff ? { engineOff } : {}),
      ...createScope(
        adapterSet(
          adapters.map((adapter) =>
            adapter.info().id === SIM_SOURCE_ID
              ? // 模拟 A 股也走日序列存档（每条车道一份内存里的）：浏览器测试拨时钟存几天、再按日期取回，走的是真路径。
                withOverrides(
                  withIntradaySeries(
                    withDaySeries(
                      simAdapter({ barsOnly, fault, universe: fullMarket ? createAshareUniverse() : undefined }),
                      { store: createSeriesStore({}) },
                    ),
                    { store: createIntradayStore({ now: () => clock.now() }), live: clock },
                  ),
                  overrides,
                )
              : adapter,
          ),
          sources.adapters,
        ),
        clock,
        trading
          ? (scope) =>
              createTrading({
                scope,
                path: trading.dataDir ? join(trading.dataDir, `${id}.sqlite`) : ':memory:',
                replayVenues: trading.replayVenues,
                ...(trading.paperVenues ? { paperVenues: trading.paperVenues } : {}),
                decorateVenue: trading.decorateVenue,
                testing: true,
              })
          : undefined,
        engine,
      ),
      connected: (connection) => void connections.add(connection),
      disconnected: (connection) => void connections.delete(connection),
    }
    tasks?.attach(id, clock)
    // 异动事件源在车道上跑：拨时钟就取一轮 cn.changes 与 cn.boards（模拟 A 股，按这条车道的时间），事件进这条车道的收件箱。
    // 规则存在内存里（每条车道一份内置的五条），时间用车道的钟。测试车道没有通知渠道：需要处理的规则只进收件箱。
    const watch = inbox
      ? createCnWatchService({ scope, inbox: inbox.of(id), store: createCnWatchStore({ now: clock.now }) })
      : null
    if (watch) cnWatch?.set(id, watch)
    const lane: Lane = {
      id,
      token: generateToken(),
      agentToken: generateToken(),
      clock,
      scope,
      connections,
      sources,
      fault,
      watch,
      overrides,
    }
    lanes.set(id, lane)
    byToken.set(digest(lane.token).toString('base64url'), { lane, role: 'ui' })
    byToken.set(digest(lane.agentToken).toString('base64url'), { lane, role: 'agent' })
    return lane
  }

  function remove(lane: Lane) {
    tasks?.detach(lane.id)
    lane.watch?.close()
    cnWatch?.delete(lane.id)
    // 删车道的仓库失败（目录删不干净之类）只记一笔，不能变成未处理的拒绝把整个测试服务带倒（#2653 浏览器测试撞过）
    laneHealth.delete(lane.id)
    laneData.remove(lane.id).catch((error: unknown) => console.error(`[lanes] 删车道 ${lane.id} 的仓库失败`, error))
    laneRates.remove(lane.id)
    pageCalls?.detach(lane.id)
    mcp?.detach(lane.id)
    lanes.delete(lane.id)
    byToken.delete(digest(lane.token).toString('base64url'))
    byToken.delete(digest(lane.agentToken).toString('base64url'))
    for (const connection of lane.connections) connection.shutdown()
    lane.scope.trading?.close()
    lane.sources.close().catch((error: unknown) => console.error(`[lanes] 关车道 ${lane.id} 的扩展失败`, error))
  }

  return {
    count: () => lanes.size,
    sourceManagementOf: (principal) => lanes.get(principal)?.sources.management,
    async dataStatusOf(principal) {
      const lane = lanes.get(principal)
      if (!lane) return null
      const scope = await laneData.scopeOf(lane.id, lane.clock.now, () => simFeedOf(lane))
      const health = healthOf(lane)
      return {
        ...scope,
        sourceOf: (series) => health.backfill(scope.sourceOf(series), series.instrument),
        health: health.sources(() => lane.scope.resolve(SIM_SOURCE_ID, lane.scope.clock)),
        rate: () => laneRates.snapshots(lane.id),
      }
    },
    scope: (principal: Principal) => (principal === MAIN_PRINCIPAL ? main : (lanes.get(principal)?.scope ?? null)),
    resolveToken(token) {
      const found = byToken.get(digest(token).toString('base64url'))
      return found ? { principal: found.lane.id, role: found.role } : null
    },
    closing() {
      for (const lane of lanes.values()) remove(lane)
    },
    close: () => main.trading?.close(),
    async route(request, response, port) {
      if (request.headers.host !== `127.0.0.1:${port}` || request.headers.origin !== undefined) {
        reply(response, 403, { error: 'forbidden' })
        return true
      }
      const bearer = request.headers.authorization
      const presented = bearer?.startsWith('Bearer ') ? bearer.slice('Bearer '.length) : ''
      if (presented === '' || !timingSafeEqual(digest(presented), admin)) {
        reply(response, 401, { error: 'unauthorized' })
        return true
      }
      const parts = new URL(request.url ?? '/', 'http://127.0.0.1').pathname.split('/').filter(Boolean)
      // ['__test', 'lanes', <lane>?, 'clock'?]
      const lane = parts[2] === undefined ? undefined : lanes.get(parts[2])
      if (request.method === 'POST' && parts.length === 2 && parts[1] === 'lanes') {
        const body = await readJson(request)
        const now = body?.now
        const barsOnly = body?.barsOnly
        const fullMarket = body?.fullMarket
        if (
          body === null ||
          (now !== undefined && (typeof now !== 'number' || !Number.isFinite(now))) ||
          (barsOnly !== undefined && typeof barsOnly !== 'boolean') ||
          (fullMarket !== undefined && typeof fullMarket !== 'boolean')
        ) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        const created = create(typeof now === 'number' ? now : Date.now(), barsOnly === true, fullMarket === true)
        reply(response, 200, { lane: created.id, token: created.token, agentToken: created.agentToken })
        return true
      }
      if (parts[1] === 'lanes' && parts.length >= 3 && !lane) {
        reply(response, 404, { error: 'not_found' })
        return true
      }
      // 部件走独立子域。行情运行器只装进调用方指定的车道。
      const scoped = parts[1] === 'lanes' && parts[3] === 'packs'
      const packs = scoped ? lane?.sources.packs : parts[1] === 'packs' ? widgetPacks : undefined
      const base = scoped ? 4 : 2
      if (packs) {
        if (request.method === 'POST' && parts.length === base) {
          const body = await readJson(request)
          if (typeof body?.dir !== 'string') {
            reply(response, 400, { error: 'invalid_request' })
            return true
          }
          try {
            const inspection = await packs.inspect(body.dir)
            const status = await packs.load(body.dir, { confirmed: inspection.permissions })
            reply(response, 200, { id: status.id })
          } catch (error) {
            reply(response, 400, {
              error: 'invalid_pack',
              message: error instanceof Error ? error.message : String(error),
            })
          }
          return true
        }
        if (request.method === 'DELETE' && parts.length === base + 1) {
          try {
            await packs.unload(parts[base]!)
            reply(response, 200, { ok: true })
          } catch {
            reply(response, 404, { error: 'not_found' })
          }
          return true
        }
      }
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'clock') {
        const body = await readJson(request)
        const now = body?.now
        if (typeof now !== 'number' || !Number.isFinite(now)) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        lane.clock.set(now)
        // 该推的数据已经在路上才回：等这条车道上每个连接排队的、在跑的都写出去。
        await Promise.all([...lane.connections].map((connection) => connection.settled()))
        // 异动事件源这一轮取完、事件写进收件箱才回（浏览器测试拨完时钟就去看收件箱）。
        await lane.watch?.settled()
        reply(response, 200, { now })
        return true
      }
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'dataset-fault') {
        const body = await readJson(request)
        const code = body?.code
        const text = body?.text
        if (body === null || (code !== undefined && (!isReasonCode(code) || typeof text !== 'string'))) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        lane.fault.reason = code === undefined ? null : { code: code as ReasonCode, text: text as string }
        reply(response, 200, { ok: true })
        return true
      }
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'quote-time') {
        const at = (await readJson(request))?.at
        if (at !== null && typeof at !== 'number') {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        lane.fault.quoteTime = at
        reply(response, 200, { ok: true })
        return true
      }
      if (lane && inbox && request.method === 'POST' && parts.length === 4 && parts[3] === 'backfill-report') {
        const body = await readJson(request)
        const filled = body?.filled
        const skipped = body?.skipped
        if (typeof filled !== 'number' || typeof skipped !== 'number' || filled < 0 || skipped < 0) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        const series = { schema: 'ohlcv-1m' as const, instrument: 'BTC-USDT' }
        const report = {
          filled: Array.from({ length: filled }, (_, at) => ({
            series,
            from: BigInt(at),
            to: BigInt(at + 1),
            rows: 100,
          })),
          empty: [],
          skipped: Array.from({ length: skipped }, () => ({ series, reason: 'fixture' })),
        }
        inbox.of(lane.id).publish(backfillInbox(report, lane.clock.now()))
        tasks?.emit(lane.id, 'backfillDone')
        reply(response, 200, { ok: true })
        return true
      }
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'dataset-override') {
        const body = await readJson(request, MAX_OVERRIDE_BODY)
        const dataset = body?.dataset
        const params = body?.params ?? {}
        const rows = body?.rows
        if (
          typeof dataset !== 'string' ||
          typeof params !== 'object' ||
          params === null ||
          Array.isArray(params) ||
          (rows !== null && !Array.isArray(rows))
        ) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        const key = overrideKey(dataset, params as Record<string, unknown>)
        if (rows === null) lane.overrides.delete(key)
        else lane.overrides.set(key, rows as DatasetRow[])
        reply(response, 200, { ok: true })
        return true
      }
      // 往这条车道的本地仓库预置一个日线序列（来源 sim）并留一段缺口（#2377 的浏览器测试）
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'data-status') {
        const body = await readJson(request)
        const feed = simFeedOf(lane)
        const fixture = parseFixture(body)
        if (!fixture || !feed) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        await laneData.seed(lane.id, fixture, feed, lane.clock.now)
        reply(response, 200, { ok: true })
        return true
      }
      // 往这条车道的限频夹具里压一串请求（#3002 的「限速排队」）
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'rate-limit') {
        const fixture = parseRateLimitFixture(await readJson(request))
        if (!fixture) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        laneRates.push(lane.id, fixture)
        reply(response, 200, { ok: true })
        return true
      }
      // 往这条车道的本地仓库写一段模拟 A 股的日 K 与分钟 K，按夹具改坏几天（#2787 的数据体检；lane-data-health.ts）
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'data-health') {
        const feed = simFeedOf(lane)
        const fixture = parseHealthFixture(await readJson(request))
        if (!fixture || !feed) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        const { warehouse } = await laneData.scopeOf(lane.id, lane.clock.now, () => feed)
        healthOf(lane).record(fixture)
        if (warehouse) await seedDataHealth(warehouse, fixture, feed)
        reply(response, 200, { ok: true })
        return true
      }
      // 把这条车道交易库里的风控存储写坏（测「风控设置读不出来」的界面）；只许写风控那一个键
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'risk-storage') {
        const body = await readJson(request)
        const text = body?.text
        const corrupt = lane.scope.trading?.corruptKey
        if (typeof text !== 'string' || !corrupt) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        corrupt('katana.console.risk.v1', text)
        reply(response, 200, { ok: true })
        return true
      }
      if (lane && request.method === 'DELETE' && parts.length === 3) {
        remove(lane)
        reply(response, 200, { ok: true })
        return true
      }
      reply(response, 404, { error: 'not_found' })
      return true
    },
  }
}

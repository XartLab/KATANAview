// SPDX-License-Identifier: AGPL-3.0-only
import type { Adjust, Bar, Liquidation, OfflineData, OrderEvent, Trade } from '@katanaview/chart/datafeed'
import { tradeColumnChunks } from './trade-columns.ts'
import { encodeRecordedBars } from './recorded-bars.ts'
import type { TradeArchiveInput, TradeArchiveStatus } from './trade-archive.ts'
import { compressKindOf, type CompressKind } from './compress.ts'
import type { ReplayRegistry, ServiceClock } from './clock.ts'
import {
  BARS_SINCE_MAX,
  ORDERS_SINCE_MAX,
  CHUNK_BYTES,
  OPS,
  PROTOCOL_VERSION,
  STREAM_SINCE_MS,
  WireError,
  clientFrameSchema,
  hasCapability,
  replaysDatasets,
  isOpName,
  opAllows,
  servesAdjusted,
  type ErrorCode,
  type HistoryCacheStatus,
  type OpName,
  type OpParams,
  type Reason,
  type ServerFrame,
  type Since,
  type Upstream,
  upstreamOf,
  type SourceInfo,
} from './protocol.ts'
import { textOf, type Text } from './message.ts'
import type { ServedSource } from './source.ts'
import {
  ENGINE_CLAIM_OPS,
  ENGINE_INSTANCE_OPS,
  ENGINE_OPS,
  engineRoleAllows,
  isEngineOp,
  stopReason,
  type EngineHost,
  type EngineOpInput,
  type EngineOpName,
} from './engine.ts'
import { HISTORY_MAX_RANGE_MS } from './engine-history.ts'
import {
  isTradingOp,
  roleAllows,
  TRADING_OPS,
  type Role,
  type TradingHost,
  type TradingOpName,
  type TradingRequestOp,
  type TradingStreamOp,
} from './trading.ts'

// 服务一侧：一条连接上的通道多路复用（ChannelServer）。把线上的 open / close 帧翻成对 ServedSource 的调用，把结果切成帧发回去。
// 不碰传输（WebSocket 在服务包里，PR2）：收文本帧、发文本帧、协议错误交给传输层按关闭码关连接。
// 一个 op 对应 Datafeed 的一个方法（协议表见 protocol.ts 的 OPS）；能力声明里没有的 op 一律回 unsupported 带原因，
// 数据源对象上没有对应方法也一样，不拿别的凑。

export type SourcesProvider = {
  list(): readonly SourceInfo[]
  /** 清单变了（配好了 Key、源断了……）时通知；返回取消订阅函数。 */
  subscribe(listener: () => void): () => void
}

export type ChannelServerOptions = {
  version: string
  /** 墙钟。 */
  clock: ServiceClock
  replays: ReplayRegistry
  sources: SourcesProvider
  /** 按数据源 id 和时钟取数据源；同一个 (id, 时钟) 应当给同一个对象，实现自己记着，免得每个请求都新建。没有这个源返回 null。 */
  resolve(id: string, clock: ServiceClock): ServedSource | null
  /**
   * 发一个文本帧；channel 是这一帧属于哪条通道（连接级的帧没有）：传输层按通道轮流发，一条通道的大块数据不把别的通道挡在后面。
   * kind 是这条通道的数据算分时还是日 K（compress.ts），传输层按设置决定压不压；不属于这两类的不带。
   */
  send(text: string, channel?: string, kind?: CompressKind): void
  /**
   * 出站队列堵了没有（传输层的判断）。堵着时：K 线和行情只留最新（合并），逐笔、强平、盘口不能丢也不能合并，就以 slow_consumer 结束这条通道，
   * 客户端带 since 重订。请求的回答不受影响（有限，而且已经在队列里排着）。
   */
  congested?(): boolean
  /** 开通道的上限：一条连接最多多少条、每秒最多开多少条（防面板在渲染循环里反复订）；超了回 rate_limited。 */
  limits?: Partial<ChannelLimits>
  /** 连接级的协议错误（帧不合法、重复的通道 id）：传输层按这个关闭码关掉连接（1002）。 */
  protocolError(code: number, reason: string): void
  /** 数据源出错的原因（带堆栈的细节不外露给客户端，只进这里）。 */
  log?(message: string, error: unknown): void
  /** 这条连接的角色（服务按凭据定，不看请求里自称的）；不给按最小权限的 agent 算。 */
  role?: Role
  /** 交易这一族 op 的处理（决策记录 0029）；没有就回 unavailable。 */
  trading?: TradingHost
  /** 外部引擎这一族 op 的处理（engine.ts，#409）；没有就回 unavailable。 */
  engine?: EngineHost
  /** 因为环境里有测试记号而没接引擎时的变量名：给界面说清原因。 */
  engineOff?: string
  /** 本机服务存的历史的管理（historyCache.*，决策记录 0045）；没有就回 unavailable。 */
  historyCache?: HistoryCacheControl
  /** 强平常驻订阅（derivatives.watch，#1995）：把要盯的永续品种换成这一批，回 { watching: 实际订上几个, requested: 列表里的永续几个 }；没有（比如非 main 范围的连接）就回 unavailable。 */
  watchDerivatives?(symbols: readonly string[]): { watching: number; requested: number }
}

/** 回放历史块缓存的管理：占用、改上限（写完按新上限淘汰）、清空（正在读写的块留着）。 */
export type HistoryCacheControl = {
  status(): Promise<HistoryCacheStatus>
  clear(): Promise<HistoryCacheStatus>
  /** 逐笔存档（tradeArchive.*，#1786）；没有就回「没有在存」。 */
  trades?: {
    status(): Promise<TradeArchiveStatus>
    set(input: TradeArchiveInput): Promise<TradeArchiveStatus>
  }
}

export type ChannelLimits = {
  maxChannels: number
  opensPerSecond: number
  /** 毫秒时间；默认 Date.now。 */
  now: () => number
}

/** 起步值（PR2 的压测前先这样）：一个界面同时开的通道不到 50 条，每秒 200 次 open 远超正常。 */
export const DEFAULT_LIMITS = { maxChannels: 256, opensPerSecond: 200 } as const

export type ChannelServer = {
  /** 连接建立后调用一次：发 hello。 */
  start(): void
  receive(text: string): void
  /** 传输层的队列松下来了：把堵着时合并起来的 K 线与行情放出去。 */
  drain(): void
  /** 连接断了或服务关了：结束所有通道。 */
  close(): void
  /** 还没跑完的请求数（测试等「静下来」用）。 */
  pending(): number
}

type Channel = {
  abort: AbortController
  stop: () => void
  closed: boolean
  kind?: CompressKind
  /** 堵着时合并起来、还没发的内容；松下来时发出去。 */
  release?: () => void
}

type Context = {
  id: string
  signal: AbortSignal
  /** 这条连接的角色。 */
  role: Role
  /** 这个通道用的时钟：墙钟，或带 replay 时的那一段回放。 */
  clock: ServiceClock
  source: ServedSource
  info: SourceInfo
  data(body: unknown): void
  status(live: boolean, message?: Text): void
  /** 续传补不全，叫前端丢掉缓存整张重取。 */
  reset(): void
  /** 通道在跑起来之后出错（例如续传补数失败）。 */
  fail(error: unknown): void
}

/**
 * array 切块发（有 head 的先单发一帧 head：数据集的表头在前、行切块在后，全市场快照几千行不挡别的通道）；
 * trades 是历史逐笔，按列式编码分块发（trade-columns.ts）；one 整个作为一帧。
 */
type Result = { array: readonly unknown[]; head?: unknown } | { trades: readonly Trade[] } | { one: unknown }

type Stamped = { time: number; id: string }

/** 出站堵着时各订阅怎么办：键函数 = 合并（同一个键只留最新的），'end' = 以 slow_consumer 结束、让客户端带 since 重订。 */
const WHEN_CONGESTED: Partial<
  Record<OpName | TradingOpName | EngineOpName, 'end' | ((item: unknown) => string | number)>
> = {
  'bars.subscribe': (bar) => (bar as Bar).time,
  'quotes.subscribe': (entry) => (entry as [string, unknown])[0],
  'trades.subscribe': 'end',
  'liquidations.subscribe': 'end',
  'orders.subscribe': 'end',
  'depth.subscribe': 'end',
  // 交易的流：台账记录一条不能丢，堵着就结束，客户端带 since 重订；状态只留最新的，事件按 seq 各留各的；风控读数按账户、账户行情按品种留最新的。
  'ledger.watch': 'end',
  'trading.watch': (item) => {
    const entry = item as { kind: string; seq?: number }
    return entry.kind === 'state' ? 'state' : `event:${entry.seq}`
  },
  'risk.watch': (item) => (item as { account: string }).account,
  'margin.watch': (item) => (item as { account: string }).account,
  'account.quote.watch': (item) => (item as [string, unknown])[0],
  // 打板的状态每次都是全量：只留最新。
  'limitup.watch': () => 'state',
  // 账户事件是增量，丢一个状态就错了：堵着就结束通道，客户端重订拿新的快照。
  'account.watch': 'end',
  // 引擎的现状每一帧都是全量：只留最新。
  'engine.watch': () => 'view',
}

/** 引擎的运行记录；没有数据目录的服务不记。 */
function engineHistory(host: EngineHost, { from, to }: EngineOpInput<'engine.history'>) {
  if (!host.history) throw new WireError('unavailable', '这个服务没有数据目录，不记引擎的运行状态')
  if (to < from || to - from > HISTORY_MAX_RANGE_MS) throw new WireError('invalid_request', '一次最多看 7 天的运行记录')
  return host.history(from, to)
}

/** 数据源上的方法没有（能力声明说有，对象上却没有）：当作不支持，不当作内部错误。 */
function method<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new WireError('unsupported', `数据源没有 ${name}`)
  return value
}

/**
 * 复权（#460）：none 与不写一样，不往数据源带；要前、后复权而数据源没声明支持的，当作不支持报回去，
 * 不把不复权的柱当复权的给（数据源不认 adjust 时会静默忽略它）。
 */
function adjusted(info: SourceInfo, adjust: Adjust | undefined): { adjust?: Adjust } {
  if (adjust === undefined || adjust === 'none') return {}
  if (!servesAdjusted(info)) throw new WireError('unsupported', `数据源 ${info.id} 不提供复权的 K 线`)
  return { adjust }
}

/** 只提供表格的数据源没有 feed：要 K 线这一类就当作不支持。 */
const feedOf = (source: ServedSource) => {
  if (source.feed === undefined) throw new WireError('unsupported', '数据源没有 K 线')
  return source.feed
}

/** 补推：先订实时（订阅期间到的先排着），再取 since 之后的历史，历史发完按序放出排着的，不重不漏。 */
function resumable<T extends Stamped>(
  ctx: Context,
  subscribe: (on: (items: T[]) => void) => () => void,
  load: (since: Stamped) => Promise<T[]>,
  since: Stamped | undefined,
  /** 补回来的这段不全（调用方已叫前端重来）时返回真：不发残缺的这段，只发排着的实时。 */
  truncated?: (history: readonly T[]) => boolean,
): () => void {
  const emit = (items: readonly T[]) => {
    if (items.length > 0) ctx.data(items)
  }
  let backlog: T[] | null = since ? [] : null
  let closed = false
  const stop = subscribe((items) => {
    if (backlog) backlog.push(...items)
    else emit(items)
  })
  if (since) {
    load(since).then(
      (history) => {
        if (closed) return
        if (truncated?.(history)) {
          const queued = backlog ?? []
          backlog = null
          emit(queued)
          return
        }
        // 找得到那一笔就从它后面起；找不到（数据源不记 id）就从下一毫秒起。
        const at = history.findIndex((item) => item.time === since.time && item.id === since.id)
        const fresh = at >= 0 ? history.slice(at + 1) : history.filter((item) => item.time > since.time)
        emit(fresh)
        const edge = fresh.length > 0 ? fresh[fresh.length - 1] : since
        const seen = new Set<string>([edge.id])
        for (const item of fresh) if (item.time === edge.time) seen.add(item.id)
        const queued = backlog ?? []
        backlog = null
        emit(queued.filter((item) => item.time > edge.time || (item.time === edge.time && !seen.has(item.id))))
      },
      (error: unknown) => {
        if (!closed) ctx.fail(error)
      },
    )
  }
  return () => {
    closed = true
    stop()
  }
}

/** 柱的补推：同一根柱后到的版本比先到的新，所以排着的实时柱只丢掉比补推最后一根更早的。 */
function resumableBars(
  ctx: Context,
  subscribe: (on: (bars: Bar[]) => void) => () => void,
  load: () => Promise<Bar[]>,
  since: number | undefined,
): () => void {
  let backlog: Bar[] | null = since === undefined ? null : []
  let closed = false
  const emit = (bars: readonly Bar[]) => {
    if (bars.length > 0) ctx.data(bars)
  }
  const stop = subscribe((bars) => {
    if (backlog) backlog.push(...bars)
    else emit(bars)
  })
  if (since !== undefined) {
    load().then(
      (history) => {
        if (closed) return
        const queued = backlog ?? []
        backlog = null
        // 取满上限说明 since 之后还有更早的没取到，中间会缺一段：不发残缺的尾巴，叫前端整张重取（reset 帧）。
        // 之后到的实时柱照发，前端重取期间把它们排着。
        if (history.length >= BARS_SINCE_MAX) {
          ctx.reset()
          emit(queued)
          return
        }
        emit(history)
        const edge = history.length > 0 ? history[history.length - 1].time : since
        emit(queued.filter((bar) => bar.time >= edge))
      },
      (error: unknown) => {
        if (!closed) ctx.fail(error)
      },
    )
  }
  return () => {
    closed = true
    stop()
  }
}

type RequestHandler<Op extends OpName> = (ctx: Context, params: OpParams<Op>) => Promise<Result>
type StreamHandler<Op extends OpName> = (ctx: Context, params: OpParams<Op>) => () => void

const REQUESTS: { [Op in OpName as (typeof OPS)[Op]['kind'] extends 'request' ? Op : never]?: RequestHandler<Op> } = {
  'directory.get': async ({ source }) => {
    const directory = await method(source.directory, 'directory')()
    return { one: { instruments: directory.instruments, quotes: [...directory.quotes] } }
  },
  'bars.get': async ({ source, info, signal, role }, { symbol, interval, start, end, limit, adjust, offline }) => {
    let found: OfflineData | undefined
    const array = await feedOf(source).getBars({
      symbol,
      interval,
      start,
      end,
      limit,
      signal,
      ...adjusted(info, adjust),
      // 离线历史只给界面看图：agent 角色（MCP 工具）带了也不算。
      ...(offline === 'allow' && role === 'ui' ? { offline: (data: OfflineData) => void (found = data) } : {}),
    })
    return found ? { head: { offline: found }, array } : { array }
  },
  'trades.get': async ({ source, signal }, { symbol, start, end, limit }) => {
    const feed = feedOf(source)
    return { trades: await method(feed.getTrades, 'getTrades').call(feed, { symbol, start, end, limit, signal }) }
  },
  'tradeCoverage.get': async ({ source, signal }, { symbol, start, end }) => {
    const feed = feedOf(source)
    return {
      one: await method(feed.getTradeCoverage, 'getTradeCoverage').call(feed, { symbol, start, end, signal }),
    }
  },
  'tradeBars.get': async ({ source, signal }, { symbol, ms, tickSize, start, end }) => {
    const feed = feedOf(source)
    const found = await method(feed.getTradeBars, 'getTradeBars').call(feed, {
      symbol,
      ms,
      tickSize,
      start,
      ...(end === undefined ? {} : { end }),
      signal,
    })
    if (!found) return { one: null }
    const { head, bars } = encodeRecordedBars(found, tickSize)
    return { head, array: bars }
  },
  'liquidations.get': async ({ source, signal }, { symbol, start, end, limit }) => {
    const feed = feedOf(source)
    return {
      array: await method(feed.getLiquidations, 'getLiquidations').call(feed, { symbol, start, end, limit, signal }),
    }
  },
  'orders.get': async ({ source, signal }, { symbol, start, end, limit }) => {
    const feed = feedOf(source)
    return {
      array: await method(feed.getOrderEvents, 'getOrderEvents').call(feed, { symbol, start, end, limit, signal }),
    }
  },
  'depth.history': async ({ source, signal }, params) => {
    const feed = feedOf(source)
    return {
      array: await method(feed.getDepthHistory, 'getDepthHistory').call(feed, {
        symbol: params.symbol,
        start: params.start,
        end: params.end,
        step: params.step,
        group: params.group,
        depth: params.depth,
        signal,
      }),
    }
  },
  'volumeAtPrice.get': async ({ source, signal }, { symbol, start, end, group }) => {
    const feed = feedOf(source)
    return {
      array: await method(feed.getVolumeAtPrice, 'getVolumeAtPrice').call(feed, { symbol, start, end, group, signal }),
    }
  },
  'query.get': async ({ source, info, signal }, { dataset, params }) => {
    if (!info.datasets?.some((spec) => spec.id === dataset))
      throw new WireError('unsupported', `source ${info.id} has no dataset ${dataset}`)
    const { rows, ...head } = await method(source.query, 'query')(dataset, params, signal)
    return { head, array: rows }
  },
}

const STREAMS: { [Op in OpName as (typeof OPS)[Op]['kind'] extends 'stream' ? Op : never]?: StreamHandler<Op> } = {
  'quotes.subscribe': (ctx, { refs }) =>
    method(ctx.source.subscribeQuotes, 'subscribeQuotes')(
      refs,
      (quotes) => ctx.data([...quotes]),
      (live, message) => ctx.status(live, message),
    ),
  'bars.subscribe': (ctx, { symbol, interval, since, adjust, offline }) => {
    const feed = feedOf(ctx.source)
    const mode = adjusted(ctx.info, adjust)
    return resumableBars(
      ctx,
      (on) =>
        feed.subscribeBars(
          { symbol, interval, ...mode, ...(offline === 'allow' && ctx.role === 'ui' ? { offline: true } : {}) },
          (bar) => on([bar]),
          (live, message) => ctx.status(live, message),
          () => ctx.reset(),
        ),
      () => feed.getBars({ symbol, interval, start: since, limit: BARS_SINCE_MAX, signal: ctx.signal, ...mode }),
      since,
    )
  },
  'trades.subscribe': (ctx, { symbol, since }) => {
    const feed = feedOf(ctx.source)
    const subscribe = method(feed.subscribeTrades, 'subscribeTrades')
    const getTrades = method(feed.getTrades, 'getTrades')
    if (since && since.time < ctx.clock.now() - STREAM_SINCE_MS)
      ctx.status(true, /*i18n*/ { id: 'market.serve.tradesGap', message: '断线太久，中间的成交没补上' })
    return resumable<Trade>(
      ctx,
      (on) => subscribe.call(feed, { symbol }, on, (live, message) => ctx.status(live, message)),
      (stamp) =>
        getTrades.call(feed, {
          symbol,
          start: Math.max(stamp.time, ctx.clock.now() - STREAM_SINCE_MS),
          limit: 100_000,
          signal: ctx.signal,
        }),
      since,
    )
  },
  'liquidations.subscribe': (ctx, { symbol, since }) => {
    const feed = feedOf(ctx.source)
    const subscribe = method(feed.subscribeLiquidations, 'subscribeLiquidations')
    const getLiquidations = method(feed.getLiquidations, 'getLiquidations')
    if (since && since.time < ctx.clock.now() - STREAM_SINCE_MS)
      ctx.status(true, /*i18n*/ { id: 'market.serve.liquidationsGap', message: '断线太久，中间的强平没补上' })
    return resumable<Liquidation>(
      ctx,
      (on) => subscribe.call(feed, { symbol }, on, (live, message) => ctx.status(live, message)),
      (stamp) =>
        getLiquidations.call(feed, {
          symbol,
          start: Math.max(stamp.time, ctx.clock.now() - STREAM_SINCE_MS),
          limit: 100_000,
          signal: ctx.signal,
        }),
      since,
    )
  },
  'orders.subscribe': (ctx, { symbol, since }) => {
    const feed = feedOf(ctx.source)
    const subscribe = method(feed.subscribeOrderEvents, 'subscribeOrderEvents')
    const getOrderEvents = method(feed.getOrderEvents, 'getOrderEvents')
    // 逐笔委托是有状态的增量（#2638）：不能像成交那样跳过补不上的一段。断得比续传窗口久就不补，叫前端整日重建（reset 帧），从现在起只推实时。
    const resume = since && since.time >= ctx.clock.now() - STREAM_SINCE_MS ? since : undefined
    if (since && !resume) ctx.reset()
    return resumable<OrderEvent>(
      ctx,
      (on) => subscribe.call(feed, { symbol }, on, (live, message) => ctx.status(live, message)),
      (stamp) => getOrderEvents.call(feed, { symbol, start: stamp.time, limit: ORDERS_SINCE_MAX, signal: ctx.signal }),
      resume,
      // 取满上限：since 之后还有更早的没取到，同样叫前端重建。
      (history) => (history.length >= ORDERS_SINCE_MAX ? (ctx.reset(), true) : false),
    )
  },
  'depth.subscribe': (ctx, { symbol, withOrders, paperAccount }) => {
    const feed = feedOf(ctx.source)
    return method(feed.subscribeDepth, 'subscribeDepth').call(
      feed,
      { symbol, ...(withOrders ? { withOrders: true, ...(paperAccount ? { paperAccount } : {}) } : {}) },
      (update) => ctx.data(update),
      (live, message) => ctx.status(live, message),
    )
  },
  'account.watch': (ctx, params) =>
    method(ctx.source.account, 'account').subscribe(
      (event) => ctx.data(event),
      (live, message) => ctx.status(live, message),
      params.connection,
    ),
}

const invalidRequest = (error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) => {
  const [first] = error.issues
  return new WireError(
    'invalid_request',
    first ? `${first.path.map(String).join('.') || '参数'}：${first.message}` : '参数不合法',
  )
}

export function createChannelServer(options: ChannelServerOptions): ChannelServer {
  const channels = new Map<string, Channel>()
  const connection = {}
  let inFlight = 0
  let closed = false
  const limits: ChannelLimits = { ...DEFAULT_LIMITS, now: Date.now, ...options.limits }
  let windowStart = 0
  let opened = 0

  const frame = (value: ServerFrame) => {
    const id = 'id' in value ? value.id : undefined
    options.send(JSON.stringify(value), id, id === undefined ? undefined : channels.get(id)?.kind)
  }

  /** 数组分块发：每块大约不超过 CHUNK_BYTES，一个元素序列化一次、拼进帧里，不整体再序列化一遍。 */
  const sendArray = (id: string, items: readonly unknown[]) => {
    const head = `{"type":"data","id":${JSON.stringify(id)},"body":[`
    let parts: string[] = []
    let size = 0
    const flush = () => {
      if (parts.length === 0) return
      options.send(`${head}${parts.join(',')}]}`, id, channels.get(id)?.kind)
      parts = []
      size = 0
    }
    for (const item of items) {
      const text = JSON.stringify(item) ?? 'null'
      parts.push(text)
      size += text.length + 1
      if (size >= CHUNK_BYTES) flush()
    }
    flush()
  }

  const end = (id: string) => {
    const channel = channels.get(id)
    if (!channel) return
    channel.closed = true
    channels.delete(id)
    channel.abort.abort()
    channel.stop()
  }

  /** 开通道就被拒的：把 WireError 变成 error 帧（文字是错误原文，不翻译）。 */
  const refuse = (id: string, error: WireError) =>
    frame({ type: 'error', id, code: error.code as ErrorCode, message: error.message })

  const fail = (id: string, error: unknown) => {
    if (!channels.has(id)) return
    let code: ErrorCode = 'source_error'
    let message = error instanceof Error ? error.message : new WireError('source_error', '数据源出错').message
    let reason: Reason | undefined
    let since: Since | undefined
    let upstream: Upstream | undefined
    if (error instanceof WireError && error.code !== 'disconnected') {
      code = error.code
      reason = error.reason
      since = error.since
      upstream = error.upstream
    } else if (!(error instanceof Error)) {
      code = 'internal'
      message = new WireError('internal', '服务出错').message
      options.log?.(`通道 ${id} 出错`, error)
    }
    // 数据源抛的不是 WireError（币安、OKX 的请求失败）时，错误对象上的 upstream 是上游的结构化原因。
    upstream ??= code === 'source_error' ? upstreamOf(error) : undefined
    end(id)
    frame({
      type: 'error',
      id,
      code,
      message,
      ...(reason ? { reason } : {}),
      ...(since ? { since } : {}),
      ...(upstream ? { upstream } : {}),
    })
  }

  const open = (id: string, opName: string, rawParams: Record<string, unknown>) => {
    if (channels.has(id))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- WebSocket 的关闭原因，随关闭帧发出，界面不展示
      return options.protocolError(1002, '通道 id 已经在用')
    const at = limits.now()
    if (at - windowStart >= 1000) {
      windowStart = at
      opened = 0
    }
    opened += 1
    if (opened > limits.opensPerSecond) return refuse(id, new WireError('rate_limited', '通道开得太快了，稍后再试'))
    if (channels.size >= limits.maxChannels)
      return refuse(id, new WireError('rate_limited', `一条连接最多 ${limits.maxChannels} 条通道`))
    const trading = isTradingOp(opName) ? opName : null
    const engine = isEngineOp(opName) ? opName : null
    if (!trading && !engine && !isOpName(opName))
      return refuse(id, new WireError('not_found', `没有这个 op：${opName}`))
    const role: Role = options.role ?? 'agent'
    // 角色查表（决策记录 0029 第 3 节）：先看角色，再看参数，没权限的不知道参数对不对
    const allowed = trading
      ? roleAllows(role, trading)
      : engine
        ? engineRoleAllows(role, engine)
        : opAllows(role, opName as OpName)
    if (!allowed) return refuse(id, new WireError('forbidden', `${role} 角色不能调 ${opName}`))
    const def = trading ? TRADING_OPS[trading] : engine ? ENGINE_OPS[engine] : OPS[opName as OpName]
    const parsed = def.params.safeParse(rawParams)
    if (!parsed.success) return refuse(id, invalidRequest(parsed.error))
    const params = parsed.data as OpParams<OpName> & { source?: string; replay?: number }

    const kind = trading || engine ? null : compressKindOf(opName, rawParams)
    const channel: Channel = {
      abort: new AbortController(),
      stop: () => {},
      closed: false,
      ...(kind ? { kind } : {}),
    }
    channels.set(id, channel)

    const whenCongested = WHEN_CONGESTED[opName as OpName | TradingOpName | EngineOpName]
    const held = new Map<string | number, unknown>()
    // 以 slow_consumer 结束的通道（逐笔、强平）：记着发到哪一笔了，一笔没发过就是订阅那一刻，随 error 帧带给客户端当 since。
    let resumeAt: Since | undefined = trading || engine ? undefined : (params as { since?: Since }).since
    let startedAt = 0
    const resumePoint = (): Since | undefined =>
      opName === 'trades.subscribe' || opName === 'liquidations.subscribe' || opName === 'orders.subscribe'
        ? (resumeAt ?? { time: startedAt, id: '' })
        : undefined
    const release = () => {
      if (held.size === 0 || channel.closed) return
      const items = [...held.values()]
      held.clear()
      frame({ type: 'data', id, body: items })
    }
    if (typeof whenCongested === 'function') channel.release = release
    const data = (body: unknown) => {
      if (channel.closed) return
      if (whenCongested !== undefined && options.congested?.()) {
        if (whenCongested === 'end')
          return fail(
            id,
            new WireError('slow_consumer', '客户端读得太慢，通道已结束；请带 since 重订', undefined, resumePoint()),
          )
        for (const item of body as unknown[]) held.set(whenCongested(item), item)
        return
      }
      // 之前合并起来的先放出去（同一个键后到的覆盖先到的），保持先后。
      if (held.size > 0 && Array.isArray(body) && typeof whenCongested === 'function') {
        for (const item of body) held.set(whenCongested(item), item)
        return release()
      }
      frame({ type: 'data', id, body })
      if (Array.isArray(body) && body.length > 0) {
        const last = body[body.length - 1] as Partial<Since>
        if (typeof last.time === 'number' && typeof last.id === 'string') resumeAt = { time: last.time, id: last.id }
      }
    }
    const status = (live: boolean, message?: Text) => {
      // 行情断了：堵着时攒下、还没发出去的是断之前的旧价，断流通知之后再发会被当成现价，作废。
      if (!live && opName === 'quotes.subscribe') held.clear()
      if (!channel.closed) frame({ type: 'status', id, live, ...(message === undefined ? {} : { message }) })
    }
    const reset = () => {
      if (!channel.closed) frame({ type: 'reset', id })
    }
    const failHere = (error: unknown) => fail(id, error)

    try {
      if (trading) {
        const host = options.trading
        if (!host) throw new WireError('unavailable', '本机服务没有启用交易')
        if (TRADING_OPS[trading].kind === 'stream') {
          channel.stop = host.stream(trading as TradingStreamOp, params, {
            role,
            signal: channel.abort.signal,
            data,
            fail: failHere,
          })
          return
        }
        inFlight += 1
        host.request(trading as TradingRequestOp, params, { role, signal: channel.abort.signal, connection }).then(
          (result) => {
            inFlight -= 1
            if (channel.closed) return
            data(result)
            frame({ type: 'done', id })
            end(id)
          },
          (error: unknown) => {
            inFlight -= 1
            if (!channel.closed) failHere(error)
          },
        )
        return
      }
      if (engine) {
        const host = options.engine
        if (!host) {
          const mark = options.engineOff
          throw new WireError(
            'unavailable',
            mark
              ? `本机服务没有接引擎：环境变量 ${mark} 表示在跑测试。要连就设 KATANA_ENGINE_URL，或去掉 ${mark}`
              : '本机服务没有配外部引擎',
          )
        }
        // 参数已按 ENGINE_OPS[engine] 校验过；OpParams 只覆盖 OPS，引擎 op 的形状按 op 名取
        const input: unknown = params
        if (engine === 'engine.watch') {
          channel.stop = host.watch((view) => data([view]))
          return
        }
        if (engine === 'engine.backtest') {
          if (!host.backtest) throw new WireError('unavailable', '这个本机服务跑不了回测')
          channel.stop = host.backtest(input as EngineOpInput<'engine.backtest'>, (outcome) => data([outcome]))
          return
        }
        if (engine === 'engine.backtest.read') {
          if (!host.backtestRead) throw new WireError('unavailable', '这个本机服务读不了回测记录')
          const { run, grid } = input as EngineOpInput<'engine.backtest.read'>
          channel.stop = host.backtestRead(run, (outcome) => data([outcome]), grid)
          return
        }
        inFlight += 1
        const run =
          engine === 'engine.history'
            ? engineHistory(host, input as EngineOpInput<'engine.history'>)
            : engine === 'engine.stop'
              ? host.stop(stopReason((input as EngineOpInput<'engine.stop'>).reason))
              : engine === 'engine.exception.resolve'
                ? host.resolve(input as EngineOpInput<'engine.exception.resolve'>)
                : engine === 'engine.lock.release'
                  ? host.release(input as EngineOpInput<'engine.lock.release'>)
                  : engine === 'engine.drawdownGate.set'
                    ? host.setDrawdownGate(input as EngineOpInput<'engine.drawdownGate.set'>)
                    : engine === 'engine.instance.setPlanLevels'
                      ? host.setPlanLevels(
                          (input as EngineOpInput<'engine.instance.setPlanLevels'>).id,
                          input as EngineOpInput<'engine.instance.setPlanLevels'>,
                        )
                      : engine === 'engine.instance.setLimits'
                        ? host.setLimits(
                            (input as EngineOpInput<'engine.instance.setLimits'>).id,
                            input as EngineOpInput<'engine.instance.setLimits'>,
                          )
                        : engine === 'engine.instance.confirmLimits'
                          ? host.confirmLimits(
                              (input as EngineOpInput<'engine.instance.confirmLimits'>).id,
                              (input as EngineOpInput<'engine.instance.confirmLimits'>).fields,
                              (input as EngineOpInput<'engine.instance.confirmLimits'>).expected,
                            )
                          : engine === 'engine.instance.cancelLimits'
                            ? host.cancelLimits(
                                (input as EngineOpInput<'engine.instance.cancelLimits'>).id,
                                (input as EngineOpInput<'engine.instance.cancelLimits'>).fields,
                              )
                            : engine === 'engine.preview'
                              ? host.preview(input as EngineOpInput<'engine.preview'>)
                              : engine === 'engine.volumes'
                                ? host.volumes()
                                : engine === 'engine.catalog'
                                  ? host.catalog()
                                  : engine === 'engine.instance.create'
                                    ? host.create(input as EngineOpInput<'engine.instance.create'>)
                                    : engine === 'engine.instance.setParams'
                                      ? host.setParams(
                                          (input as EngineOpInput<'engine.instance.setParams'>).id,
                                          (input as EngineOpInput<'engine.instance.setParams'>).params,
                                        )
                                      : engine === 'engine.instance.adoptPosition' ||
                                          engine === 'engine.instance.leavePosition'
                                        ? host.claim(
                                            ENGINE_CLAIM_OPS[engine],
                                            (input as EngineOpInput<typeof engine>).id,
                                            (input as EngineOpInput<typeof engine>).positions,
                                          )
                                        : host.instance(
                                            ENGINE_INSTANCE_OPS[engine],
                                            (input as EngineOpInput<'engine.instance.pause'>).id,
                                            stopReason((input as EngineOpInput<'engine.instance.pause'>).reason),
                                          )
        run.then(
          (result) => {
            inFlight -= 1
            if (channel.closed) return
            data(result)
            frame({ type: 'done', id })
            end(id)
          },
          (error: unknown) => {
            inFlight -= 1
            if (!channel.closed) failHere(error)
          },
        )
        return
      }
      if (opName === 'sources.watch') {
        const send = () => data({ sources: options.sources.list() })
        send()
        channel.stop = options.sources.subscribe(send)
        return
      }
      if (opName === 'replay.set') {
        const accepted = options.replays.set(params as OpParams<'replay.set'>)
        data({ accepted })
        frame({ type: 'done', id })
        end(id)
        return
      }
      if (
        opName === 'historyCache.get' ||
        opName === 'historyCache.clear' ||
        opName === 'tradeArchive.get' ||
        opName === 'tradeArchive.set'
      ) {
        const cache = options.historyCache
        if (!cache) throw new WireError('unavailable', '本机服务没有回放历史缓存')
        const none: TradeArchiveStatus = { available: false }
        const run: Promise<HistoryCacheStatus | TradeArchiveStatus> =
          opName === 'historyCache.clear'
            ? cache.clear()
            : opName === 'historyCache.get'
              ? cache.status()
              : opName === 'tradeArchive.get'
                ? (cache.trades?.status() ?? Promise.resolve(none))
                : (cache.trades?.set(params as OpParams<'tradeArchive.set'>) ?? Promise.resolve(none))
        inFlight += 1
        run.then(
          (result) => {
            inFlight -= 1
            if (channel.closed) return
            data(result)
            frame({ type: 'done', id })
            end(id)
          },
          (error: unknown) => {
            inFlight -= 1
            if (!channel.closed) failHere(error)
          },
        )
        return
      }
      if (opName === 'derivatives.watch') {
        const watch = options.watchDerivatives
        if (!watch) throw new WireError('unavailable', '本机服务没有强平常驻订阅')
        data(watch((params as OpParams<'derivatives.watch'>).symbols))
        frame({ type: 'done', id })
        end(id)
        return
      }
      if (opName === 'replay.seen') {
        const { session, time } = params as OpParams<'replay.seen'>
        options.replays.seen(session, time)
        frame({ type: 'done', id })
        end(id)
        return
      }
      if (opName === 'replay.end') {
        const { session, time } = params as OpParams<'replay.end'>
        options.replays.end(session, time)
        frame({ type: 'done', id })
        end(id)
        return
      }

      // 以下的 op 都带 source（和可选的 replay）。
      const info = options.sources.list().find((item) => item.id === params.source)
      if (!info) throw new WireError('not_found', `没有这个数据源：${String(params.source)}`)
      const capability = (def as (typeof OPS)[OpName]).capability
      if (capability !== null && !hasCapability(info, capability))
        throw new WireError(
          'unsupported',
          `数据源 ${textOf(info.name)} 没有这项数据`,
          info.capabilities[capability]?.reason,
        )
      let clock = options.clock
      if (params.replay !== undefined) {
        if (!hasCapability(info, 'replay'))
          throw new WireError('unsupported', `数据源 ${textOf(info.name)} 不能回放`, info.capabilities.replay?.reason)
        // 行情能回放不等于表能回放：没声明的拒掉，不让回放对象上缺 query 落成「数据源没有 query」（PR #2642 评审）。
        if (opName === 'query.get' && !replaysDatasets(info))
          throw new WireError('unsupported', `数据源 ${textOf(info.name)} 回放里没有数据集`)
        const session = options.replays.clockFor(params.replay)
        if (!session) throw new WireError('not_found', `没有这一段回放：${params.replay}（先发 replay.set）`)
        clock = session
      }
      const source = options.resolve(info.id, clock)
      if (!source) throw new WireError('unavailable', `数据源 ${textOf(info.name)} 现在不可用`)
      startedAt = Math.floor(clock.now())
      const ctx: Context = {
        id,
        role,
        signal: channel.abort.signal,
        clock,
        source,
        info,
        data,
        status,
        reset,
        fail: failHere,
      }

      if (def.kind === 'stream') {
        const handler = STREAMS[opName as keyof typeof STREAMS] as StreamHandler<OpName> | undefined
        if (!handler) throw new WireError('internal', `op 没有实现：${opName}`)
        channel.stop = handler(ctx, params)
        return
      }
      const handler = REQUESTS[opName as keyof typeof REQUESTS] as RequestHandler<OpName> | undefined
      if (!handler) throw new WireError('internal', `op 没有实现：${opName}`)
      inFlight += 1
      handler(ctx, params).then(
        (result) => {
          inFlight -= 1
          if (channel.closed) return
          if ('array' in result) {
            if (result.head !== undefined) data(result.head)
            sendArray(id, result.array)
          } else if ('trades' in result)
            for (const body of tradeColumnChunks(result.trades)) frame({ type: 'data', id, body })
          else data(result.one)
          frame({ type: 'done', id })
          end(id)
        },
        (error: unknown) => {
          inFlight -= 1
          // 客户端已经取消（close 帧）：不再回话。
          if (channel.closed) return
          failHere(error)
        },
      )
    } catch (error) {
      failHere(error)
    }
  }

  return {
    start: () => frame({ type: 'hello', protocol: PROTOCOL_VERSION, version: options.version }),
    receive(text) {
      if (closed) return
      let value: unknown
      try {
        value = JSON.parse(text)
      } catch {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- WebSocket 的关闭原因，随关闭帧发出，界面不展示
        return options.protocolError(1002, '不是 JSON')
      }
      const parsed = clientFrameSchema.safeParse(value)
      if (!parsed.success)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- WebSocket 的关闭原因，随关闭帧发出，界面不展示
        return options.protocolError(1002, '帧不合法')
      const message = parsed.data
      if (message.type === 'ping') return frame({ type: 'pong' })
      if (message.type === 'close') return end(message.id)
      open(message.id, message.op, message.params)
    },
    drain() {
      for (const channel of channels.values()) channel.release?.()
    },
    close() {
      closed = true
      for (const id of channels.keys()) end(id)
    },
    pending: () => inFlight,
  }
}

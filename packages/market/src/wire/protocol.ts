// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { tradeArchiveInputSchema } from './trade-archive.ts'
import { datasetSpecSchema } from './dataset.ts'
import type { Message, Text } from './message.ts'
import type { Role } from './trading.ts'

// 前端与本机服务之间的线上约定（#324，决策记录 0020；说明见 docs/architecture/local-service.md）。
// 这个目录前端和服务都引用：只有类型、校验和纯函数，不碰 Node 也不碰 DOM（依赖规则 market-wire-pure）；
// 导入一律带 .ts 后缀，服务的 Node 入口（--experimental-strip-types）可以直接加载它。
//
// 形状的出处（2026-10-16 读，只照思路自己写）：
// - 一条 WebSocket 上多路逻辑通道、open / data / close 与 done / error：OpenChart 的 Hose（longsurf-ai/openchart，
//   common/hose/README.md、docs/architecture/hose.md）；客户端帧严格、出错分连接 / 通道两层。
// - 每个 op 对应图表包 Datafeed 的一个方法，形状见图表包决策记录 0007 / 0009 / 0010。
// - 能力声明（数据源 × 数据集，缺什么写原因）：TSP 的 backend/app/data_providers/capabilities.py（shy3130/tick-stock-panel）。
// 线上用 JSON 文本帧：JSON 表示不了 Infinity、NaN、undefined，所以「不限条数」的 limit 写成 null，可选字段缺省即没有。

/**
 * 线上约定的版本：不兼容的改动才加一（加 op、加可选字段、加能力键、加错误码不算），同时改子协议名。
 * 6：品种 id 从「代码@数据源」换成「代码.场所」，所有带品种的参数与数据都变了（#1638）；5：文字字段（状态、原因、数据源的名字与说明、告警与交易结果的消息）可以是消息描述符，前端按界面语言翻（#1541）；4：query.get 的回答先发表头、再把行分块发（#648）；3：trades.get 的回答改成列式的 TradeColumns（#347）；2：数据源声明一组交易所。
 */
export const PROTOCOL_VERSION = 6

/** WebSocket 的子协议名（带版本）；一次性票据以 `ticket.<票据>` 作为第二个子协议出示（PR2 起，见 local-service.md）。 */
export const SUBPROTOCOL = `katana.v${PROTOCOL_VERSION}`
export const TICKET_SUBPROTOCOL_PREFIX = 'ticket.'

/** 请求的响应分块：一帧里的数组大约不超过这么多字节，免得一块大历史把别的通道挡在后面。 */
export const CHUNK_BYTES = 256 * 1024
/** 客户端发来的一帧最多多大（超了传输层关连接，关闭码 1009）。 */
export const MAX_CLIENT_FRAME_BYTES = 64 * 1024
/** 续传：断线重订柱时最多补推多少根；逐笔、强平最多补推多久（毫秒）。沿用模拟市场原来的补推上限。 */
export const BARS_SINCE_MAX = 2000
export const STREAM_SINCE_MS = 10 * 60_000
/** 续传：逐笔委托断线重订时最多补推多少条，取满就当补不全、叫前端重建（#2638）。依据: 沿用逐笔、强平续传每次取的条数上限（serve.ts 的 100_000）。 */
export const ORDERS_SINCE_MAX = 100_000

// ---- 能力声明 ----

export const CAPABILITY_IDS = [
  'directory',
  'bars',
  'quotes',
  'trades',
  'tradeQuotes',
  'liquidations',
  /** 逐笔委托（A 股 L2 委托级：加单、撤单、成交带双方委托号，KATANAview #2637）。 */
  'orders',
  'depth',
  'depthHistory',
  'volumeAtPrice',
  'replay',
  /** 能读这个交易所账户的余额、持仓、委托、成交（只读，#405）。 */
  'account',
  /** 能通过本机服务下单（#405 起声明，但只读这一版一直是 ok: false；下单要等执行网关）。 */
  'trading',
  /** 能按数据集取表（query.get，#441，决策记录 0030）；提供哪些数据集写在 SourceInfo.datasets。 */
  'query',
] as const
export type CapabilityId = (typeof CAPABILITY_IDS)[number]

/**
 * 缺什么、取不到的原因：not_configured 缺 Key 或没登录；source_unsupported 这个源本来就没有；tier_insufficient 套餐不够；disconnected 源现在断了（未连接）；
 * 后五个是数据集取不到时（query.get，dataset.ts）：timeout 上游超时；format_changed 上游格式变了；non_trading_day 非交易日；not_ready 数据还没出；preparing 第一次要的数据服务正在后台取，取完就有。error 其他。
 */
export const REASON_CODES = [
  'not_configured',
  'source_unsupported',
  'tier_insufficient',
  'disconnected',
  'timeout',
  'format_changed',
  'non_trading_day',
  'not_ready',
  'preparing',
  'error',
] as const
export type ReasonCode = (typeof REASON_CODES)[number]

/** 线上的消息描述符（message.ts 的 Message）：values 的值可以又是一条消息，所以递归。 */
export const messageSchema: z.ZodType<Message> = z.lazy(() =>
  z
    .object({
      id: z.string().min(1).max(200),
      message: z.string().max(500),
      values: z.record(z.string(), z.union([z.string().max(500), z.number(), messageSchema])).optional(),
    })
    .strict(),
)
/** 给人看的一段话：字符串（专名、数据源给的原话）或消息描述符。 */
export const textSchema = (max: number): z.ZodType<Text> => z.union([z.string().max(max), messageSchema])

/** 后台正在取的进度：取到几个、一共几个（还不知道总数是 null）。只跟 preparing 一起给。 */
export type ReasonProgress = { done: number; total: number | null }
const progressSchema = z.object({
  done: z.number().int().nonnegative(),
  total: z.number().int().positive().nullable(),
})

const reasonSchema = z.object({
  code: z.enum(REASON_CODES),
  text: textSchema(500),
  progress: progressSchema.optional(),
})
export type Reason = { code: ReasonCode; text: Text; progress?: ReasonProgress }

/** bars 的 intervals：'all' 任何合法周期都能给；或列出能给的，synthesized 是其中从更小周期合出来的。 */
const intervalsSchema = z.union([
  z.literal('all'),
  z.object({ list: z.array(z.string().max(32)), synthesized: z.array(z.string().max(32)) }),
])
export type Intervals = z.infer<typeof intervalsSchema>

/** 复权方式（#460，同图表包 Datafeed 的 Adjust）：不复权、前复权、后复权。 */
export const ADJUST_MODES = ['none', 'forward', 'backward'] as const

const capabilitySchema = z.object({
  ok: z.boolean(),
  reason: reasonSchema.optional(),
  intervals: intervalsSchema.optional(),
  /** 只在 bars 上：true 是能按比例口径给前、后复权的柱（bars.get / bars.subscribe 收 adjust）；不写就是不支持，前端不出复权开关。 */
  adjust: z.boolean().optional(),
  /**
   * 只在 query 上：true 是回放里也按回放时刻出表（query.get 带 replay 编号时用这一段回放的时钟取）；不写就是回放里没有数据集。
   * 行情能回放不等于表能回放：币安、OKX 的回放只放 K 线与逐笔，回放对象上没有 query，表只有实时的（PR #2642 评审）。
   */
  replay: z.boolean().optional(),
  /** 只在 trades 上：true 是本机存着逐笔，能直接要足迹柱与覆盖情况（tradeBars.get、tradeCoverage.get，#1786）。 */
  archive: z.boolean().optional(),
  /** 只在 trades 上：能单独查询逐笔覆盖（tradeCoverage.get），无需存档或预建足迹柱。 */
  coverage: z.boolean().optional(),
})
export type Capability = z.infer<typeof capabilitySchema>

export const SOURCE_STATES = ['ready', 'needs_setup', 'unavailable'] as const

/**
 * 回放里一类产品（现货、永续……）的历史（#394，决策记录 0032）：逐笔最多能从现在往回取多久（毫秒，null 是全程都有）、取不到时给人看的原因，
 * 和取不到逐笔时按 K 线估算用的最细周期。交易所的连接器按它截逐笔，回放场所按它定这一段按逐笔撮合还是按 K 线估算。
 */
const replayHistorySchema = z
  .object({
    product: z.string().min(1).max(32),
    finest: z.string().min(1).max(32),
    tradesWindowMs: z.number().positive().nullable(),
    text: textSchema(500),
    /**
     * 写了就是：现取逐笔赶不上回放（OKX 每页 100 笔，BTC 永续 5 分钟要一百多页、十几秒），只有本机存着的这几段能按逐笔撮合，别处按 K 线估算；
     * 逐笔面板不受影响，照旧现取。to 是 null：一直录到现在。
     */
    stored: z
      .array(z.object({ instrument: z.string().min(1).max(128), from: z.number(), to: z.number().nullable() }).strict())
      .max(256)
      .optional(),
  })
  .strict()
export type ReplayHistory = z.infer<typeof replayHistorySchema>

export const sourceInfoSchema = z.object({
  id: z.string().min(1).max(64),
  /** 这个数据源供数的交易所（一个连接可以供好几个，如 A 股的沪、深、北）；至少一个。 */
  venues: z.array(z.string().min(1).max(64)).min(1).max(16),
  name: textSchema(100),
  scope: textSchema(100),
  note: textSchema(500),
  /** 最早有数据的时刻（毫秒 epoch）。 */
  firstTime: z.number().finite(),
  state: z.enum(SOURCE_STATES),
  /**
   * 没写的能力就是没有（等同 { ok: false }）。不认识的能力键丢掉、不拒收整个数据源：加能力键不升协议版本，
   * 更新的服务多声明一项，这一版的界面照样认得这个数据源（#623 上 Codex 的提醒）。
   */
  capabilities: z
    .record(z.string(), capabilitySchema)
    .transform(
      (all) =>
        Object.fromEntries(
          Object.entries(all).filter(([id]) => (CAPABILITY_IDS as readonly string[]).includes(id)),
        ) as Partial<Record<CapabilityId, Capability>>,
    ),
  /** 回放里各类产品的历史；没写的产品（和没写这一项的数据源，如模拟市场）回放时逐笔全程都有。 */
  replayHistory: z.array(replayHistorySchema).max(16).optional(),
  /** 能提供的数据集（能力 query）；没写就是没有。 */
  datasets: z.array(datasetSpecSchema).max(256).optional(),
})
export type SourceInfo = z.infer<typeof sourceInfoSchema>

/** 数据源有没有这项能力。 */
export const hasCapability = (info: SourceInfo, id: CapabilityId): boolean => info.capabilities[id]?.ok === true

/**
 * 是不是行情源（有 K 线）：声明了 bars，哪怕现在断着（disconnected）也算；没写 bars、或写明本来就没有（source_unsupported）的
 * 是只提供表格的数据源（只有数据集），前端不把它当行情源（不进品种路由，不让「有没有连上行情」变真）。
 */
/** 这个数据源能不能给复权的 K 线（bars 能力在、并且声明了 adjust）。 */
export const servesAdjusted = (info: SourceInfo): boolean =>
  info.capabilities.bars?.ok === true && info.capabilities.bars.adjust === true

/** 这个数据源回放里能不能按回放时刻出表：有回放能力，并且 query 能力上声明了 replay。 */
export const replaysDatasets = (info: SourceInfo): boolean =>
  hasCapability(info, 'replay') && info.capabilities.query?.ok === true && info.capabilities.query.replay === true

export const servesBars = (info: SourceInfo): boolean => {
  const bars = info.capabilities.bars
  return bars !== undefined && (bars.ok || bars.reason?.code !== 'source_unsupported')
}

/**
 * 这类产品回放到 at 这一刻（墙钟 wall）还有没有逐笔：没有就只能按 K 线估算，给出估算用的最细周期与原因；有是 null。
 * 逐笔能取的区间是 [wall − tradesWindowMs, …)，随墙钟往前走；写了 stored 的，还得在本机存着的那一段里。
 */
export function replayTradesGap(
  history: readonly ReplayHistory[] | undefined,
  product: string,
  instrument: string,
  at: number,
  wall: number,
): { finest: string; text: Text } | null {
  const entry = history?.find((item) => item.product === product)
  if (!entry) return null
  const kept =
    !entry.stored ||
    entry.stored.some((item) => item.instrument === instrument && at >= item.from && at <= (item.to ?? wall))
  if (kept && (entry.tradesWindowMs === null || at >= wall - entry.tradesWindowMs)) return null
  return { finest: entry.finest, text: entry.text }
}

// ---- 本机服务存的历史（本地数据仓库，决策记录 0045） ----

/** 本机服务存的历史的现状：persistent 为假是服务没有数据目录、只用内存（重启就没了，占用不适用，是 0）。仓库不自动淘汰，所以没有上限。 */
export type HistoryCacheStatus = { persistent: boolean; usedBytes: number }

// ---- 回放时钟参数 ----

/** 回放时钟的参数（前端的 Replay 是它的超集）：服务用同一个纯函数 replayTime 算回放时刻。rev 单调，服务只收更大的。 */
export const replayClockSchema = z
  .object({
    session: z.number().int().min(1),
    rev: z.number().int().min(0),
    step: z.number().finite().positive(),
    speed: z.number().finite().positive(),
    playing: z.boolean(),
    wall: z.number().finite(),
    time: z.number().finite(),
  })
  .strict()
export type ReplayClockParams = z.infer<typeof replayClockSchema>

// ---- op 与参数 ----

const text = (max: number) => z.string().min(1).max(max)
const finite = z.number().finite()

/** 不限条数：Infinity 在线上写成 null，收到时还原。 */
const limit = z
  .number()
  .min(0)
  .nullable()
  .transform((value) => value ?? Number.POSITIVE_INFINITY)

const sourceShape = { source: text(64), replay: z.number().int().min(1).optional() }
const historyShape = { ...sourceShape, symbol: text(64), start: finite.optional(), end: finite.optional(), limit }
/** 复权：不写就是不复权。 */
const adjustShape = { adjust: z.enum(ADJUST_MODES).optional() }
/** 看图的请求许用离线历史（本机的文件、本机存的日线）；不写就是不许。只对 ui 角色算数（serve.ts）。 */
const offlineShape = { offline: z.literal('allow').optional() }
const sinceTrade = z.object({ time: finite, id: z.string().max(128) }).strict()

export type OpKind = 'request' | 'stream'

/** roles 不写就是两个角色都能调；写了只给这几个角色（决策记录 0029 第 3 节，跟 TRADING_OPS 同一种查表）。 */
type OpDef = { kind: OpKind; capability: CapabilityId | null; roles?: readonly Role[]; params: z.ZodTypeAny }

export const OPS = {
  'sources.watch': { kind: 'stream', capability: null, params: z.object({}).strict() },
  'replay.set': { kind: 'request', capability: null, params: replayClockSchema },
  /** 页面播到了 time：回放撮合只走到这里（replay-matching.ts）。只由发起回放的那一页的主线程发。 */
  'replay.seen': {
    kind: 'request',
    capability: null,
    params: z.object({ session: z.number().int().min(1), time: z.number().finite() }).strict(),
  },
  /** time 是退出时页面停在的那一刻。 */
  'replay.end': {
    kind: 'request',
    capability: null,
    params: z.object({ session: z.number().int().min(1), time: z.number().finite().optional() }).strict(),
  },
  // 本机服务存的历史（决策记录 0045，取代 0033 的块缓存与它的上限）：看占用、清空（只清本地仓库）。只给 ui：这是用户在设置里做的事，Agent 不碰。回 HistoryCacheStatus。
  'historyCache.get': { kind: 'request', capability: null, roles: ['ui'], params: z.object({}).strict() },
  'historyCache.clear': { kind: 'request', capability: null, roles: ['ui'], params: z.object({}).strict() },
  // 逐笔存档（#1786）：录哪些品种、留几天、最多占多少，和现在的进度、缺口、占用。同上只给 ui。
  'tradeArchive.get': { kind: 'request', capability: null, roles: ['ui'], params: z.object({}).strict() },
  'tradeArchive.set': { kind: 'request', capability: null, roles: ['ui'], params: tradeArchiveInputSchema },
  // 强平常驻订阅（#1995）：界面把自选与工作区里的永续品种全量交给本机服务，服务常驻订阅它们的强平流并存档（面板关了也在攒）。
  // 只给 ui；回 { watching }（实际订了几个，超过上限的被截掉）。
  'derivatives.watch': {
    kind: 'request',
    capability: null,
    roles: ['ui'],
    params: z.object({ symbols: z.array(text(64)).max(500) }).strict(),
  },
  'directory.get': { kind: 'request', capability: 'directory', params: z.object(sourceShape).strict() },
  'quotes.subscribe': {
    kind: 'stream',
    capability: 'quotes',
    params: z.object({ ...sourceShape, refs: z.array(text(64)).max(500) }).strict(),
  },
  'bars.get': {
    kind: 'request',
    capability: 'bars',
    params: z.object({ ...historyShape, interval: text(32), ...adjustShape, ...offlineShape }).strict(),
  },
  'bars.subscribe': {
    kind: 'stream',
    capability: 'bars',
    params: z
      .object({
        ...sourceShape,
        symbol: text(64),
        interval: text(32),
        since: finite.optional(),
        ...adjustShape,
        ...offlineShape,
      })
      .strict(),
  },
  'trades.get': { kind: 'request', capability: 'trades', params: z.object(historyShape).strict() },
  // 原始逐笔可验证的覆盖范围。无法确认该品种的覆盖时回 null。
  'tradeCoverage.get': {
    kind: 'request',
    capability: 'trades',
    params: z.object({ ...sourceShape, symbol: text(64), start: finite, end: finite }).strict(),
  },
  // 本机存档预建的时间柱（带价位明细，trade-archive.ts 的 WireBar），只在 archive 能力下使用。
  'tradeBars.get': {
    kind: 'request',
    capability: 'trades',
    params: z
      .object({
        ...sourceShape,
        symbol: text(64),
        ms: z.number().int().positive().max(86_400_000),
        tickSize: finite.positive(),
        start: finite,
        end: finite.optional(),
      })
      .strict(),
  },
  'trades.subscribe': {
    kind: 'stream',
    capability: 'trades',
    params: z.object({ ...sourceShape, symbol: text(64), since: sinceTrade.optional() }).strict(),
  },
  'liquidations.get': { kind: 'request', capability: 'liquidations', params: z.object(historyShape).strict() },
  'liquidations.subscribe': {
    kind: 'stream',
    capability: 'liquidations',
    params: z.object({ ...sourceShape, symbol: text(64), since: sinceTrade.optional() }).strict(),
  },
  'orders.get': { kind: 'request', capability: 'orders', params: z.object(historyShape).strict() },
  'orders.subscribe': {
    kind: 'stream',
    capability: 'orders',
    params: z.object({ ...sourceShape, symbol: text(64), since: sinceTrade.optional() }).strict(),
  },
  'depth.subscribe': {
    kind: 'stream',
    capability: 'depth',
    params: z
      .object({
        ...sourceShape,
        symbol: text(64),
        withOrders: z.boolean().optional(),
        paperAccount: text(128).optional(),
      })
      .strict(),
  },
  'depth.history': {
    kind: 'request',
    capability: 'depthHistory',
    params: z
      .object({
        ...sourceShape,
        symbol: text(64),
        start: finite,
        end: finite,
        step: finite,
        group: finite.positive().optional(),
        depth: z.number().int().min(1).optional(),
      })
      .strict(),
  },
  'volumeAtPrice.get': {
    kind: 'request',
    capability: 'volumeAtPrice',
    params: z
      .object({ ...sourceShape, symbol: text(64), start: finite, end: finite, group: finite.positive().optional() })
      .strict(),
  },
  // 按数据集取一张表（#441，决策记录 0030）：回一个 DatasetTable（dataset.ts）。参数由数据源按数据集的定义校验。推送型以后再加订阅。
  'query.get': {
    kind: 'request',
    capability: 'query',
    params: z.object({ ...sourceShape, dataset: text(64), params: z.record(z.string(), z.unknown()) }).strict(),
  },
  // 账户（只读，#405）：先推一个 snapshot，之后推增量（形状见 account.ts）。没有回放：账户是真的，不是行情。
  // 只给 ui（#424）：账户的余额、持仓、委托不给 Agent 直接读。它由数据源的账户适配器供，不归交易模块，所以留在这张表里、不进 TRADING_OPS。
  'account.watch': {
    kind: 'stream',
    capability: 'account',
    roles: ['ui'],
    params: z.object({ source: text(64), connection: text(64).optional() }).strict(),
  },
} as const satisfies Record<string, OpDef>

export type OpName = keyof typeof OPS
export const isOpName = (name: string): name is OpName => Object.hasOwn(OPS, name)
/** 这个角色能不能调这个 op（基础表里没写 roles 的两个角色都能调）。 */
export const opAllows = (role: Role, op: OpName): boolean => {
  const roles = (OPS[op] as OpDef).roles
  return roles === undefined || roles.includes(role)
}

/** 校验之后的参数（limit 已还原成 Infinity）。 */
export type OpParams<Op extends OpName> = z.output<(typeof OPS)[Op]['params']>
/** 客户端发出去的参数（limit 是 number | null）。 */
export type OpInput<Op extends OpName> = z.input<(typeof OPS)[Op]['params']>

// ---- 帧 ----

const frameId = z.string().min(1).max(64)

/** 客户端到服务的帧：严格，多一个未知字段就是协议错误（传输层关连接，1002）。 */
export const clientFrameSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('open'),
      id: frameId,
      op: z.string().min(1).max(64),
      params: z.record(z.string(), z.unknown()),
    })
    .strict(),
  z.object({ type: z.literal('close'), id: frameId }).strict(),
  z.object({ type: z.literal('ping') }).strict(),
])
export type ClientFrame = z.infer<typeof clientFrameSchema>

/**
 * 通道出错的代码：invalid_request 参数不对；not_found 没有这个 op、数据源、回放段；forbidden 这条连接的角色不能调这个 op（交易这一族，trading.ts）；unsupported 能力声明里没有这项；
 * unavailable 数据源暂时不可用；source_error 数据源拒绝了这次请求（message 是给人看的原因）；slow_consumer 客户端读得太慢，
 * 通道被结束（逐笔、强平的 error 帧带 since：从哪一笔之后重订，一笔都没收到过也有，所以不会漏）；rate_limited 开通道太快；internal 服务自己出错（原因只进服务日志）。
 * disconnected 不会出现在线上：客户端的链路在连接断开时自己造。
 */
export const ERROR_CODES = [
  'invalid_request',
  'not_found',
  'forbidden',
  'unsupported',
  'unavailable',
  'source_error',
  'slow_consumer',
  'rate_limited',
  'internal',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

/**
 * 上游（交易所）拒绝时的结构化原因，随 error 帧给前端（#1670）：前端按它出排障的话，不去解析 message 的文字（文案一改就坏）。
 * code 是交易所自己的错误码（币安 { code, msg } 里的 code、OKX 的 50105 一类，写成字符串），没有错误码、只有 HTTP 状态时是 `http:<状态码>`（如 `http:451`）；
 * status 是 HTTP 状态码，拿到响应才有。两项都可缺：认不出的前端显示 message 原文。
 */
export type Upstream = { code?: string; status?: number }

export type ServerFrame =
  | { type: 'hello'; protocol: number; version: string }
  | { type: 'data'; id: string; body: unknown }
  | { type: 'status'; id: string; live: boolean; message?: Text }
  /** 订阅的续传补不全：请前端丢掉缓存重取。bars.subscribe（断得比 BARS_SINCE_MAX 根还久）与 orders.subscribe（比 STREAM_SINCE_MS 久或取满 ORDERS_SINCE_MAX，#2638）会发。 */
  | { type: 'reset'; id: string }
  | { type: 'done'; id: string }
  | {
      type: 'error'
      id: string
      code: ErrorCode
      message: string
      reason?: Reason
      since?: Since
      upstream?: Upstream
    }
  | { type: 'pong' }

/** 逐笔、强平续传的位置：最后一笔的时间与 id（还一笔没收到过时是订阅那一刻，id 为空串）。 */
export type Since = { time: number; id: string }

/** 通道上的错误：线上的 error 帧，或客户端链路断开（code 为 disconnected）。 */
export class WireError extends Error {
  readonly code: ErrorCode | 'disconnected'
  readonly reason?: Reason
  readonly since?: Since
  readonly upstream?: Upstream
  constructor(code: ErrorCode | 'disconnected', message: string, reason?: Reason, since?: Since, upstream?: Upstream) {
    super(message)
    this.name = 'WireError'
    this.code = code
    if (reason) this.reason = reason
    if (since) this.since = since
    if (upstream) this.upstream = upstream
  }
}

/** 数据源抛出的错误带不带上游的结构化原因（错误对象上的 upstream 字段，形状同 Upstream；形状不对当没有）。 */
export function upstreamOf(error: unknown): Upstream | undefined {
  const value = typeof error === 'object' && error !== null ? (error as { upstream?: unknown }).upstream : undefined
  if (typeof value !== 'object' || value === null) return undefined
  const { code, status } = value as { code?: unknown; status?: unknown }
  const upstream: Upstream = {
    ...(typeof code === 'string' && code !== '' ? { code } : {}),
    ...(typeof status === 'number' && Number.isFinite(status) ? { status } : {}),
  }
  return upstream.code === undefined && upstream.status === undefined ? undefined : upstream
}

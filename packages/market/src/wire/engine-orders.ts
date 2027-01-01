// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 引擎的下单意图（#1490，ADR 0042 第 1 条）：Nautilus 里的下单策略不直接下单，把意图发给本机服务，服务交给执行网关
// （交易锁、0021 账户限额、实例额度都在下单前拦），再回 ack 或 reject。走桥的同一条连接，不另开通道。
// 帧是引擎发来的，所以形状严格校验（.strict()）；数量和价格是十进制字符串，不经浮点。
// 之后的状态（成交、部分成交、撤单、被交易所拒）由服务发回同一条连接：order.update、order.fill（#1493）。
// 快照是引擎发给服务的，服务没有别的路把消息推回引擎，所以这两种帧是服务发给引擎的；引擎重连后发 order.resume 带上收到的最后一个 ts，服务补发之后的。
//
// 字段名用桥一贯的 snake_case。帧自己的 `type` 是帧名，下单的类型字段因此叫 `order_type`（#1490 的票里写作 type，会和帧名撞键）。

const DECIMAL = /^(0|[1-9]\d{0,17})(\.\d{1,18})?$/
const decimal = z.string().regex(DECIMAL, 'must be a decimal number')
const instanceId = z.string().min(1).max(128)
const clientOrderId = z.string().min(1).max(64)
const version = z.number().int()

export const engineOrderSubmitSchema = z
  .object({
    v: version,
    type: z.literal('order.submit'),
    instance_id: instanceId,
    client_order_id: clientOrderId,
    instrument: z.string().min(1).max(64),
    side: z.enum(['buy', 'sell']),
    order_type: z.enum(['market', 'limit', 'stop', 'stop_limit']),
    qty: decimal,
    price: decimal.optional(),
    stop_price: decimal.optional(),
    reduce_only: z.boolean(),
  })
  .strict()

export const engineOrderAmendSchema = z
  .object({
    v: version,
    type: z.literal('order.amend'),
    instance_id: instanceId,
    client_order_id: clientOrderId,
    request_id: clientOrderId.optional(),
    qty: decimal.optional(),
    price: decimal.optional(),
    stop_price: decimal.optional(),
  })
  .strict()

export const engineOrderCancelSchema = z
  .object({
    v: version,
    type: z.literal('order.cancel'),
    instance_id: instanceId,
    client_order_id: clientOrderId,
  })
  .strict()

export type EngineOrderSubmit = z.output<typeof engineOrderSubmitSchema>
export type EngineOrderAmend = z.output<typeof engineOrderAmendSchema>
export type EngineOrderCancel = z.output<typeof engineOrderCancelSchema>
export type EngineOrderIntent = EngineOrderSubmit | EngineOrderAmend | EngineOrderCancel

/** 引擎发来的下单类帧的帧名。 */
export const ENGINE_ORDER_FRAMES = ['order.submit', 'order.amend', 'order.cancel', 'order.resume'] as const

/**
 * 拒单是哪一项拦的（reject 帧的 check）：lock 交易锁；account_limit 0021 的账户限额；max_position、max_order_notional 实例额度；
 * instance_state 实例不在运行（暂停、风控暂停、已停时只放行减仓）；reduce_only 带了 reduce_only 却会加仓；
 * instance 没有这个实例或实例没带编号；venue 账户的场所没接（OKX 归 #407）；invalid 请求本身不对（品种、数量、价位……）；margin 保证金。
 */
export const ENGINE_ORDER_CHECKS = [
  'lock',
  'account_limit',
  'max_position',
  'max_order_notional',
  'instance_state',
  'reduce_only',
  'instance',
  'venue',
  'invalid',
  'margin',
  'unknown',
] as const
export type EngineOrderCheck = (typeof ENGINE_ORDER_CHECKS)[number]

const signedDecimal = z.string().regex(/^-?(0|[1-9]\d{0,17})(\.\d{1,18})?$/, 'must be a decimal number')

/** Nautilus 的订单状态名（OrderStatus）；台账的 working 对 ACCEPTED，partial 对 PARTIALLY_FILLED，其余同名。 */
export const ENGINE_ORDER_STATUSES = [
  'ACCEPTED',
  'PARTIALLY_FILLED',
  'FILLED',
  'CANCELED',
  'REJECTED',
  'EXPIRED',
] as const

/**
 * 服务发给引擎的订单状态：只推引擎自己下的单（#1493）。ts 是服务发出这一帧的墙钟毫秒，严格递增，是 order.resume 的续传游标。
 * 帧是服务发的，用 schema 只为两头（服务的测试、k-atana 的契约）对同一份形状。
 */
export const engineOrderUpdateSchema = z
  .object({
    v: version,
    type: z.literal('order.update'),
    client_order_id: clientOrderId,
    venue_order_id: z.string().min(1),
    status: z.enum(ENGINE_ORDER_STATUSES),
    filled_qty: decimal,
    avg_px: decimal.nullable(),
    ts: z.number().int().nonnegative(),
  })
  .strict()

/** 一笔成交：fee 是这笔成交各项费用换成同一币种后的合计（扣费为正、返佣为负），fee_currency 是那个币种。 */
export const engineOrderFillSchema = z
  .object({
    v: version,
    type: z.literal('order.fill'),
    client_order_id: clientOrderId,
    venue_order_id: z.string().min(1),
    trade_id: z.string().min(1),
    last_qty: decimal,
    last_px: decimal,
    fee: signedDecimal,
    fee_currency: z.string().nullable(),
    liquidity: z.enum(['maker', 'taker', 'none']),
    ts: z.number().int().nonnegative(),
  })
  .strict()

/** 引擎重连后发：带上自己收到的最后一个 ts，服务补发这之后的帧（没收到过任何帧发 0）。 */
export const engineOrderResumeSchema = z
  .object({ v: version, type: z.literal('order.resume'), since: z.number().int().nonnegative() })
  .strict()

export type EngineOrderUpdate = z.output<typeof engineOrderUpdateSchema>
export type EngineOrderFill = z.output<typeof engineOrderFillSchema>
export type EngineOrderResume = z.output<typeof engineOrderResumeSchema>
/** 网关交出来的更新（还没带协议版本 v，桥发出去时盖上）。 */
export type EngineOrderFeedItem = Omit<EngineOrderUpdate, 'v'> | Omit<EngineOrderFill, 'v'>

/** 服务回给引擎的：收了（venue_order_id 是台账里的委托号）或拒了（reason 是给人看的原因，check 是哪一项）。 */
export type EngineOrderReply =
  | { v: number; type: 'order.ack'; client_order_id: string; venue_order_id: string }
  | { v: number; type: 'order.reject'; client_order_id: string; reason: string; check: EngineOrderCheck }

/** 实例额度要的几个数（从额度里取，网关不依赖额度的完整形状）。 */
export type InstanceOrderLimits = { maxPosition?: string | undefined; maxOrderNotional?: string | undefined }

/** 桥交给网关的处理器（入口接线时装上，桥自己不引执行网关）：处理一条意图，回复帧；以及某个实例的账户是否经网关。 */
export type EngineOrderGateway = {
  handle(intent: EngineOrderIntent, instance: EngineOrderInstance | null): EngineOrderReply
  /** 这个账户的下单是不是经网关（有场所）：界面据此写「下单前拦」还是「事后守」。 */
  gated(account: string): boolean
  /**
   * 交易锁锁着吗（#1494，ADR 0042 写指令那张表「恢复：交易锁锁着时拒绝」）：桥转发 instance.resume 之前问它。锁在服务的交易模块里
   * （决策记录 0029），桥不引执行层，由入口接线时连同这个口一起交给桥；网关还没准备好时算锁着（同交易状态里的 locked）。
   */
  locked(): boolean
  /**
   * 引擎自己下的单的订单与成交更新（#1493）：每次变化推一批帧（已带 v 与 ts）。桥在入口接线时订一次，连着引擎时把帧发过去，没连着的先留在 backlog。
   */
  watch(listener: (items: EngineOrderFeedItem[]) => void): () => void
  /** ts 大于 since 的帧，按发出的次序；引擎重连发 order.resume 时补发。 */
  backlog(since: number): EngineOrderFeedItem[]
}

/** 处理一条意图时服务已知的实例信息（从最近一帧快照和额度取，不信引擎帧里自报的）。 */
export type EngineOrderInstance = {
  id: string
  account: string
  state: string
  limits: InstanceOrderLimits | null
}

/** 被拒的引擎单的记录（服务留最近几十条，运行中心列出来）：at 是服务的墙钟。 */
export type EngineOrderRejectRecord = {
  at: number
  instance: string
  clientOrderId: string
  check: EngineOrderCheck
  reason: string
  /** 被拒的下单帧自己带的品种和价位（限价取 price，止损取 stop_price），市价单没有价位。改单的帧没有品种，改了价位的从快照里查原单补上；查不到、没改价位和撤单的两样都不带。 */
  instrumentId?: string
  price?: string
}

/** 引擎单的拦截发生在下单前（经网关）还是事后（专用账户模式，服务只能看快照）。 */
export type EngineGuardMode = 'before' | 'after'

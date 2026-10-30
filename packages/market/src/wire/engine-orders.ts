// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 引擎的下单意图（#1490，ADR 0042 第 1 条）：Nautilus 里的下单策略不直接下单，把意图发给本机服务，服务交给执行网关
// （交易锁、0021 账户限额、实例额度都在下单前拦），再回 ack 或 reject。走桥的同一条连接，不另开通道。
// 帧是引擎发来的，所以形状严格校验（.strict()）；数量和价格是十进制字符串，不经浮点。
// 订单与成交的状态在台账里，引擎要看就读快照里的订单与持仓，这里不另开推送。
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
export const ENGINE_ORDER_FRAMES = ['order.submit', 'order.amend', 'order.cancel'] as const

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

/** 服务回给引擎的：收了（venue_order_id 是台账里的委托号）或拒了（reason 是给人看的原因，check 是哪一项）。 */
export type EngineOrderReply =
  | { v: number; type: 'order.ack'; client_order_id: string; venue_order_id: string }
  | { v: number; type: 'order.reject'; client_order_id: string; reason: string; check: EngineOrderCheck }

/** 实例额度要的几个数（从额度里取，网关不依赖额度的完整形状）。 */
export type InstanceOrderLimits = { maxPosition: string; maxOrderNotional: string }

/** 桥交给网关的处理器（入口接线时装上，桥自己不引执行网关）：处理一条意图，回复帧；以及某个实例的账户是否经网关。 */
export type EngineOrderGateway = {
  handle(intent: EngineOrderIntent, instance: EngineOrderInstance | null): EngineOrderReply
  /** 这个账户的下单是不是经网关（有场所）：界面据此写「下单前拦」还是「事后守」。 */
  gated(account: string): boolean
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
}

/** 引擎单的拦截发生在下单前（经网关）还是事后（专用账户模式，服务只能看快照）。 */
export type EngineGuardMode = 'before' | 'after'

// SPDX-License-Identifier: AGPL-3.0-only
// QMT 桥的线协议（服务一侧；桥是 bridges/qmt/katanaqmt，Python）。形状与桥的 core.py / xt_adapter.py 一一对应，改一边要改另一边。
// 传输：桥开 WebSocket，本机服务去连（照外部引擎桥 v1，docs/architecture/trading/engines.md）；一条文本帧一个 JSON。
//   服务 → 桥：{op:'auth',token} 第一帧；{op:'snapshot'|'limits'|'ping'|'order'|'cancel', id, ...}，order 与 cancel 带 auth（一次性授权令牌，token.ts）。
//   桥 → 服务：hello、snapshot、limits、ack（下单与撤单的回答）、pong、event（xtquant 的推送，带递增的 seq）、error。
// 桥只做格式检查；A 股规则（手数、涨跌停、T+1、时段）在网关里。数量单位是股，价格与金额是十进制字符串。

import { z } from 'zod'
import { tryParseJsonUnknown } from '../../safe-json.ts'

export const QMT_PROTOCOL_VERSION = 2

const decimal = z.string().regex(/^-?\d+(\.\d+)?$/)
const side = z.enum(['buy', 'sell', 'unknown'])
/** working 已报（含未报、待报）、cancelling 待撤（已报待撤、部成待撤）、partial 部成、filled 已成、canceled 已撤与部撤、rejected 废单。 */
const status = z.enum(['working', 'cancelling', 'partial', 'filled', 'canceled', 'rejected', 'unknown'])

export const bridgeOrderSchema = z.object({
  order_id: z.string(),
  sysid: z.string().default(''),
  code: z.string(),
  side,
  qty: z.number().int(),
  price: decimal,
  traded: z.number().int(),
  avg_price: decimal,
  status,
  status_code: z.number().int().optional(),
  status_msg: z.string().default(''),
  /** 下单时带的委托备注：我们的单是网关的 clientOrderId，没有或对不上的是外部单。 */
  remark: z.string().default(''),
  /** QMT 的策略名：QMT 内的策略、客户端手工单各有自己的名字，我们的单是 katana。 */
  strategy_name: z.string().default(''),
  time: z.number(),
})
export type BridgeOrder = z.infer<typeof bridgeOrderSchema>

export const bridgeTradeSchema = z.object({
  trade_id: z.string(),
  order_id: z.string(),
  sysid: z.string().default(''),
  code: z.string(),
  side,
  qty: z.number().int(),
  price: decimal,
  amount: decimal.default('0'),
  remark: z.string().default(''),
  strategy_name: z.string().default(''),
  time: z.number(),
})
export type BridgeTrade = z.infer<typeof bridgeTradeSchema>

export const bridgePositionSchema = z.object({
  code: z.string(),
  volume: z.number().int(),
  /** 可用数量（T+1：当天买入的不在里面）。 */
  can_use: z.number().int(),
  avg_price: decimal,
  market_value: decimal,
})
export type BridgePosition = z.infer<typeof bridgePositionSchema>

export const bridgeAssetSchema = z.object({ cash: decimal, frozen: decimal, market_value: decimal, total: decimal })
export type BridgeAsset = z.infer<typeof bridgeAssetSchema>

export const limitsSchema = z.object({ up: decimal, down: decimal, pre_close: decimal })
export type BridgeLimits = z.infer<typeof limitsSchema>

const helloSchema = z.object({
  type: z.literal('hello'),
  v: z.number(),
  account: z.string(),
  env: z.enum(['sim', 'live']),
  xt: z.enum(['connected', 'disconnected']),
  time: z.number(),
})
export type BridgeHello = z.infer<typeof helloSchema>

const snapshotSchema = z.object({
  type: z.literal('snapshot'),
  id: z.number(),
  time: z.number(),
  asset: bridgeAssetSchema,
  positions: z.array(bridgePositionSchema),
  orders: z.array(bridgeOrderSchema),
  trades: z.array(bridgeTradeSchema),
  /** 桥收下了、QMT 还没做完的下单（委托备注）：不在 orders 里也不能当成没有。旧版的桥不带。 */
  placing: z.array(z.string()).optional(),
})
export type BridgeSnapshot = z.infer<typeof snapshotSchema>

const ackSchema = z.discriminatedUnion('ok', [
  z.object({ type: z.literal('ack'), id: z.number(), ok: z.literal(true), order_id: z.string().optional() }),
  z.object({ type: z.literal('ack'), id: z.number(), ok: z.literal(false), code: z.string(), message: z.string() }),
])

const eventSchema = z.discriminatedUnion('kind', [
  z.object({ type: z.literal('event'), seq: z.number(), kind: z.literal('asset'), data: bridgeAssetSchema }),
  z.object({ type: z.literal('event'), seq: z.number(), kind: z.literal('position'), data: bridgePositionSchema }),
  z.object({ type: z.literal('event'), seq: z.number(), kind: z.literal('order'), data: bridgeOrderSchema }),
  z.object({ type: z.literal('event'), seq: z.number(), kind: z.literal('trade'), data: bridgeTradeSchema }),
  z.object({
    type: z.literal('event'),
    seq: z.number(),
    kind: z.literal('xt'),
    data: z.object({ state: z.enum(['connected', 'disconnected']) }),
  }),
  z.object({
    type: z.literal('event'),
    seq: z.number(),
    kind: z.literal('order_error'),
    data: z.object({ order_id: z.string(), remark: z.string().default(''), message: z.string() }),
  }),
  z.object({
    type: z.literal('event'),
    seq: z.number(),
    kind: z.literal('cancel_error'),
    data: z.object({ order_id: z.string(), message: z.string() }),
  }),
])
export type BridgeEvent = z.infer<typeof eventSchema>

const replySchemas = [
  snapshotSchema,
  ackSchema,
  z.object({ type: z.literal('limits'), id: z.number(), code: z.string(), limits: limitsSchema.nullable() }),
  z.object({ type: z.literal('pong'), id: z.number().nullable().optional(), time: z.number() }),
] as const
const replySchema = z.union(replySchemas)
export type BridgeReply = z.infer<typeof replySchema>

const errorSchema = z.object({ type: z.literal('error'), code: z.string(), message: z.string().optional() })

export type BridgeFrame =
  | { kind: 'hello'; hello: BridgeHello }
  | { kind: 'event'; event: BridgeEvent }
  | { kind: 'reply'; reply: BridgeReply }
  | { kind: 'error'; code: string }

/** 解一帧；不合形状是 null（调用方记一条日志，不当崩溃）。 */
export function parseFrame(text: string): BridgeFrame | null {
  const raw = tryParseJsonUnknown(text)
  if (!raw.ok) return null
  const value: unknown = raw.data
  const type = (value as { type?: unknown } | null)?.type
  if (type === 'hello') {
    const parsed = helloSchema.safeParse(value)
    return parsed.success ? { kind: 'hello', hello: parsed.data } : null
  }
  if (type === 'event') {
    const parsed = eventSchema.safeParse(value)
    return parsed.success ? { kind: 'event', event: parsed.data } : null
  }
  if (type === 'error') {
    const parsed = errorSchema.safeParse(value)
    return parsed.success ? { kind: 'error', code: parsed.data.code } : null
  }
  const parsed = replySchema.safeParse(value)
  return parsed.success ? { kind: 'reply', reply: parsed.data } : null
}

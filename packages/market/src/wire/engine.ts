// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { Role } from './trading.ts'

// 外部引擎（Nautilus）这一族 op 与引擎桥的帧（#409；形状见 docs/architecture/trading/engines.md「桥：只读 + 停止」）。
// 引擎在自己的专用账户上跑、自己当那个账户的网关：KATANA 只读它的订单、成交、持仓、账户和运行状态，唯一能发的是「停止」。
// 引擎进程自己开本机 WebSocket（k-atana 的 engine_node，协议 v1），本机服务去连它、把快照转给界面；服务不拉起引擎。
// 桥上的字段名照 Nautilus 的执行回报（client_order_id、order_side、order_status、filled_qty、avg_px、last_px……），
// 这里校验一遍再换成驼峰，名字仍是 Nautilus 的词。数值是十进制字符串，时间是 UTC 毫秒（同台账）。
// 同 trading.ts 的规矩：只有类型、校验和纯函数，不碰 Node 与 DOM。

export const ENGINE_BRIDGE_VERSION = 1
/** 引擎桥的默认地址（k-atana engine_node 的 DEFAULT_PORT）。 */
export const ENGINE_BRIDGE_URL = 'ws://127.0.0.1:47710'
/** 桥每 0.5 秒推一帧；这么久没收到就当它不在了（界面写「引擎没有回音」）。 */
export const ENGINE_STALE_MS = 3000

const UI: readonly Role[] = ['ui']
/** 停止原因最多多少个字符（界面的输入框按它限长）。 */
export const ENGINE_STOP_REASON_MAX = 500

/** 停止原因去掉首尾空白；空的不发（引擎一侧照「没填」记）。 */
export function stopReason(reason: string | undefined): string | undefined {
  const trimmed = reason?.trim()
  return trimmed ? trimmed : undefined
}

export const ENGINE_OPS = {
  // 引擎的现状：先推一次，之后每收到桥的一帧、或服务和桥的连接变了就推。只读。
  'engine.watch': { kind: 'stream', roles: UI, params: z.object({}).strict() },
  // 叫引擎停：只撤未成交的入场单，止损留在交易所（引擎一侧的约定）。回答是桥的回执，桥不在就是失败。
  // reason 是人填的停止原因（#708，可不填：停止永远能发）；引擎记进它的干预日志，没填它记「panel stop (未填)」。
  'engine.stop': {
    kind: 'request',
    roles: UI,
    params: z.object({ reason: z.string().max(ENGINE_STOP_REASON_MAX).optional() }).strict(),
  },
} as const

export type EngineOpName = keyof typeof ENGINE_OPS
export type EngineOpInput<Op extends EngineOpName> = z.input<(typeof ENGINE_OPS)[Op]['params']>
export const isEngineOp = (name: string): name is EngineOpName => Object.hasOwn(ENGINE_OPS, name)
export const engineRoleAllows = (role: Role, op: EngineOpName): boolean =>
  (ENGINE_OPS[op].roles as readonly Role[]).includes(role)

// ---- 桥的帧（snake_case，照 Nautilus）→ 我们的形状 ----

const num = z.string().max(64)
const optionalNum = num.nullable()
const ms = z.number().int().nonnegative()
const name = z.string().max(128)

const orderSchema = z
  .object({
    client_order_id: name,
    venue_order_id: name.nullable(),
    strategy_id: name,
    instrument_id: name,
    order_side: name,
    order_type: name,
    order_status: name,
    quantity: num,
    filled_qty: num,
    price: optionalNum,
    trigger_price: optionalNum,
    avg_px: optionalNum,
    reduce_only: z.boolean(),
    plan_id: name.nullable(),
    role: name.nullable(),
    ts_last: ms.nullable(),
  })
  .transform((o) => ({
    clientOrderId: o.client_order_id,
    venueOrderId: o.venue_order_id,
    strategyId: o.strategy_id,
    instrumentId: o.instrument_id,
    orderSide: o.order_side,
    orderType: o.order_type,
    orderStatus: o.order_status,
    quantity: o.quantity,
    filledQty: o.filled_qty,
    price: o.price,
    triggerPrice: o.trigger_price,
    avgPx: o.avg_px,
    reduceOnly: o.reduce_only,
    planId: o.plan_id,
    role: o.role,
    tsLast: o.ts_last,
  }))

const fillSchema = z
  .object({
    trade_id: name,
    client_order_id: name,
    venue_order_id: name.nullable(),
    strategy_id: name,
    instrument_id: name,
    order_side: name,
    last_qty: num,
    last_px: num,
    commission: optionalNum,
    commission_currency: name.nullable(),
    ts_event: ms.nullable(),
  })
  .transform((f) => ({
    tradeId: f.trade_id,
    clientOrderId: f.client_order_id,
    venueOrderId: f.venue_order_id,
    strategyId: f.strategy_id,
    instrumentId: f.instrument_id,
    orderSide: f.order_side,
    lastQty: f.last_qty,
    lastPx: f.last_px,
    commission: f.commission,
    commissionCurrency: f.commission_currency,
    tsEvent: f.ts_event,
  }))

const positionSchema = z
  .object({
    instrument_id: name,
    strategy_id: name,
    position_side: name,
    quantity: num,
    avg_px_open: optionalNum,
    realized_pnl: optionalNum,
    unrealized_pnl: optionalNum,
    ts_opened: ms.nullable(),
  })
  .transform((p) => ({
    instrumentId: p.instrument_id,
    strategyId: p.strategy_id,
    positionSide: p.position_side,
    quantity: p.quantity,
    avgPxOpen: p.avg_px_open,
    realizedPnl: p.realized_pnl,
    unrealizedPnl: p.unrealized_pnl,
    tsOpened: p.ts_opened,
  }))

const strategySchema = z
  .object({
    strategy_id: name,
    // 策略在等信号、手上没有计划时 plan_id 为 null、side 为 flat（引擎的趋势策略这类常驻策略）。
    plan_id: name.nullable(),
    instrument_id: name,
    side: z.enum(['long', 'short', 'flat']),
    state: name,
    done: z.boolean(),
    entry_price: optionalNum,
    stop_price: optionalNum,
    extreme: optionalNum,
    errors: z.array(z.string().max(2000)).max(100),
    // 来自策略库的哪个策略、哪个版本（k-atana #197）；人写的开盘计划、或还不带这两个字段的引擎是 null。
    catalog_id: name.nullable().default(null),
    catalog_version: name.nullable().default(null),
  })
  .transform((s) => ({
    strategyId: s.strategy_id,
    catalogId: s.catalog_id,
    catalogVersion: s.catalog_version,
    planId: s.plan_id,
    instrumentId: s.instrument_id,
    side: s.side,
    state: s.state,
    done: s.done,
    entryPrice: s.entry_price,
    stopPrice: s.stop_price,
    extreme: s.extreme,
    errors: s.errors,
  }))

// 策略库（k-atana #197，docs/adr/2026-10-22-strategy-library.md）：引擎把整个库连同版本和状态随每帧发来。
// 状态 research / paper / live / retired 是引擎一侧的词，这里不收窄成枚举：多一档也照原样显示。
const catalogEntrySchema = z
  .object({
    id: name,
    name: z.string().max(200),
    version: name,
    status: name,
    markets: z.array(name).max(20),
    summary: z.string().max(2000),
    sources: z.array(z.string().max(500)).max(50),
    params: z.record(z.string().max(128), z.unknown()),
    path: z.string().max(500),
  })
  .transform((c) => ({
    id: c.id,
    name: c.name,
    version: c.version,
    status: c.status,
    markets: c.markets,
    summary: c.summary,
    sources: c.sources,
    params: c.params,
    path: c.path,
  }))

// 人工干预记录（#708，k-atana #220 的干预日志 interventions.jsonl 的一行）：停止、恢复、改配置这些人做的事，谁做的、为什么。
// 现在的引擎只把它写进自己的 JSONL、快照里不带；带了才显示，不带界面写「引擎未提供」，不在面板一侧自己造。
// recorded_at 引擎写 ISO 8601（datetime.isoformat()），也收 UTC 毫秒；读不出的时间是 null。action、source 是引擎的词，不收窄成枚举。
const interventionSchema = z
  .object({
    recorded_at: z.union([ms, z.string().max(64)]),
    action: name,
    source: name,
    reason: z.string().max(2000),
  })
  .transform((i) => {
    const at = typeof i.recorded_at === 'number' ? i.recorded_at : Date.parse(i.recorded_at)
    return { recordedAt: Number.isFinite(at) ? at : null, action: i.action, source: i.source, reason: i.reason }
  })

/** 引擎桥的一帧快照（校验过、换成驼峰）。 */
export const engineSnapshotSchema = z
  .object({
    v: z.literal(ENGINE_BRIDGE_VERSION),
    type: z.literal('snapshot'),
    engine: z
      .object({
        node: name,
        exec: name,
        venue: name,
        state: name,
        // 引擎为什么停着（面板停止过、要人在本机 engine --resume 才解）；没停为 null，旧引擎不带。
        halted: z.string().max(2000).nullable().optional(),
        ts: ms.nullable(),
      })
      .passthrough(),
    account: z.object({
      account_id: name.nullable(),
      balances: z.array(z.object({ currency: name, total: num, free: num, locked: num })).max(100),
    }),
    strategies: z.array(strategySchema).max(100),
    catalog: z.array(catalogEntrySchema).max(500).default([]),
    orders: z.array(orderSchema).max(5000),
    fills: z.array(fillSchema).max(5000),
    positions: z.array(positionSchema).max(1000),
    interventions: z.array(interventionSchema).max(1000).optional(),
  })
  .transform((s) => ({
    engine: {
      node: s.engine.node,
      /** replay 回放、sandbox 本机模拟撮合、okx-demo 交易所模拟盘。 */
      exec: s.engine.exec,
      venue: s.engine.venue,
      /** running / stopped。 */
      state: s.engine.state,
      halted: s.engine.halted ?? null,
      ts: s.engine.ts,
    },
    account: { accountId: s.account.account_id, balances: s.account.balances },
    strategies: s.strategies,
    catalog: s.catalog,
    orders: s.orders,
    fills: s.fills,
    positions: s.positions,
    /** 人工干预记录；引擎没带这个字段是 null（界面写「引擎未提供」），带了空数组是「还没有」。 */
    interventions: s.interventions ?? null,
  }))

export type EngineSnapshot = z.output<typeof engineSnapshotSchema>
export type EngineOrder = EngineSnapshot['orders'][number]
export type EngineFill = EngineSnapshot['fills'][number]
export type EnginePosition = EngineSnapshot['positions'][number]
export type EngineStrategy = EngineSnapshot['strategies'][number]
export type EngineCatalogEntry = EngineSnapshot['catalog'][number]
export type EngineIntervention = NonNullable<EngineSnapshot['interventions']>[number]

/** 桥对停止的回执。 */
export const engineAckSchema = z.object({
  v: z.literal(ENGINE_BRIDGE_VERSION),
  type: z.literal('ack'),
  cmd: z.literal('stop'),
  ok: z.boolean(),
  message: z.string().max(2000).optional(),
})

// ---- 服务推给界面的 ----

/** engine.watch 推的元素：服务和桥的连接状态 + 最近一帧快照。 */
export type EngineView = {
  /** connecting 正在连（含断线后重连）；connected 连着；off 本机服务没配引擎。 */
  link: 'connecting' | 'connected' | 'off'
  url: string
  /** 连不上、帧不对时的原因。 */
  message?: string
  /** 最近一帧；从没收到过是 null。断线后保留最后一帧，界面按 receivedAt 标「过时」。 */
  snapshot: EngineSnapshot | null
  /** 收到最近一帧的时刻（服务的墙钟）。 */
  receivedAt: number | null
}

export type EngineStopResult = { ok: true } | { ok: false; message: string }

/** 引擎这一族 op 在服务一侧的处理（ChannelServer 调它；实现在 packages/service/src/engines/）。 */
export type EngineHost = {
  watch(push: (view: EngineView) => void): () => void
  /** reason：人填的停止原因（已去空白，空的是 undefined）。 */
  stop(reason?: string): Promise<EngineStopResult>
}

/** 桥还活着吗：连着，而且最近 ENGINE_STALE_MS 内收到过一帧。 */
export const engineFresh = (view: EngineView, now: number): boolean =>
  view.link === 'connected' && view.receivedAt !== null && now - view.receivedAt <= ENGINE_STALE_MS

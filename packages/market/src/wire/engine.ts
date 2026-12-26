// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import {
  instanceBudgetSchema,
  type EngineBudgetResult,
  type EngineBudgetState,
  type InstanceBudget,
} from './engine-budget.ts'
import { checkParams, parseParamsSchema, type ParamsSchema } from './engine-params.ts'
import type { EngineGuardMode, EngineOrderGateway, EngineOrderRejectRecord } from './engine-orders.ts'
import type { Role } from './trading.ts'

// 外部引擎（Nautilus）这一族 op 与引擎桥的帧（#409；形状见 docs/architecture/trading/engines.md「桥」）。
// 引擎在自己的专用账户上跑、自己当那个账户的网关：KATANA 只读它的订单、成交、持仓、账户和运行状态，唯一能发的是「停止」。
// 引擎进程自己开本机 WebSocket（k-atana 的 engine_node，协议 v2，ADR 0042），本机服务去连它、把快照转给界面；服务不拉起引擎。
// 桥上的字段名照 Nautilus 的执行回报（client_order_id、order_side、order_status、filled_qty、avg_px、last_px……），
// 这里校验一遍再换成驼峰，名字仍是 Nautilus 的词。数值是十进制字符串，时间是 UTC 毫秒（同台账）。
// 同 trading.ts 的规矩：只有类型、校验和纯函数，不碰 Node 与 DOM。

export const ENGINE_BRIDGE_VERSION = 2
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

const instanceId = z.string().min(1).max(128)
const instanceCommandParams = z
  .object({ id: instanceId, reason: z.string().max(ENGINE_STOP_REASON_MAX).optional() })
  .strict()
// 认领指令带上用户看到的全部待认领仓；数量是带方向的十进制字符串，原样转给引擎（引擎按 Decimal 比场上，对不上就拒）。
const claimParams = z
  .object({
    id: instanceId,
    positions: z
      .array(z.object({ instrumentId: z.string().min(1).max(128), quantity: z.string().min(1).max(64) }).strict())
      .min(1)
      .max(100),
  })
  .strict()
export type EngineClaimPosition = z.output<typeof claimParams>['positions'][number]

/** 挂策略时的实例名：引擎用它当策略的 strategy_id（订单标签、计划号前缀），规则照 k-atana 策略库的 _ID。 */
export const ENGINE_INSTANCE_NAME = /^[A-Za-z0-9_]{1,20}$/
const paramValues = z
  .record(z.string().min(1).max(128), z.unknown())
  .refine((value) => Object.keys(value).length <= 100, 'at most 100 parameters')

/** 挂策略（k-atana attach.py）：策略库编号、实例名、品种（策略有单独的品种参数时）、账户、参数、可选的额度。 */
export const engineCreateSchema = z
  .object({
    catalogId: z.string().min(1).max(128),
    name: z.string().regex(ENGINE_INSTANCE_NAME, 'letters, digits and underscores, 1-20 characters'),
    instrument: z.string().min(1).max(128).optional(),
    account: z.string().min(1).max(128).optional(),
    params: paramValues,
    budget: instanceBudgetSchema.optional(),
  })
  .strict()
export type EngineCreateInput = z.input<typeof engineCreateSchema>

// ---- 引擎的节点限额（k-atana#3838、#3840）：引擎持有，写在 engine.toml，界面经桥读和改 ----

/** 这个执行端动的是不是真钱：只有认得的模拟执行端才算否，认不得的按真钱。 */
export const isRealMoneyExec = (exec: string): boolean => !['sandbox', 'replay', 'okx-demo'].includes(exec)

export const ENGINE_LIMIT_FIELDS = [
  'max_notional',
  'max_daily_loss',
  'max_position_notional',
  'price_band',
  'max_quote_age',
  'max_spread_bps',
  'max_fills_per_window',
  'fill_window_secs',
] as const
export type EngineLimitField = (typeof ENGINE_LIMIT_FIELDS)[number]

// 金额与比例是十进制字符串，个数和秒是整数，null 是不查。
const engineLimitValue = z.union([z.string().max(64), z.number().int(), z.null()])
export type EngineLimitValue = z.output<typeof engineLimitValue>
export type EngineLimitValues = Partial<Record<EngineLimitField, EngineLimitValue>>

export const ENGINE_OPS = {
  'engine.limits.set': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        values: z.partialRecord(z.enum(ENGINE_LIMIT_FIELDS), engineLimitValue),
        confirmed: z.boolean(),
        // 放宽时带界面看到的现值，引擎对不上就拒。
        expected: z.partialRecord(z.enum(ENGINE_LIMIT_FIELDS), engineLimitValue).optional(),
        reason: z.string().max(500),
      })
      .strict(),
  },
  'engine.limits.confirm': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        fields: z.array(z.enum(ENGINE_LIMIT_FIELDS)).min(1),
        expected: z.partialRecord(z.enum(ENGINE_LIMIT_FIELDS), engineLimitValue),
      })
      .strict(),
  },
  'engine.limits.cancel': {
    kind: 'request',
    roles: UI,
    params: z.object({ fields: z.array(z.enum(ENGINE_LIMIT_FIELDS)).optional() }).strict(),
  },
  // 引擎的现状：先推一次，之后每收到桥的一帧、或服务和桥的连接变了就推。只读。
  'engine.watch': { kind: 'stream', roles: UI, params: z.object({}).strict() },
  // 叫引擎停：只撤未成交的入场单，止损留在交易所（引擎一侧的约定）。回答是桥的回执，桥不在就是失败。
  // reason 是人填的停止原因（#708，可不填：停止永远能发）；引擎记进它的干预日志，没填它记「panel stop (未填)」。
  'engine.stop': {
    kind: 'request',
    roles: UI,
    params: z.object({ reason: z.string().max(ENGINE_STOP_REASON_MAX).optional() }).strict(),
  },
  // 实例的控制（ADR 0042 第 3 条，#1475）：暂停、只停开仓、恢复、停止，参数都是 {id, reason?}；改参数 {id, params}。
  'engine.instance.pause': { kind: 'request', roles: UI, params: instanceCommandParams },
  'engine.instance.stopEntries': { kind: 'request', roles: UI, params: instanceCommandParams },
  'engine.instance.resume': { kind: 'request', roles: UI, params: instanceCommandParams },
  'engine.instance.stop': { kind: 'request', roles: UI, params: instanceCommandParams },
  // 认不出来源的旧仓（k-atana #3848）：是策略的就接管，是用户自己的就别动。没有待认领的、和场上不一致的由引擎拒，原因原样带回。
  'engine.instance.adoptPosition': { kind: 'request', roles: UI, params: claimParams },
  'engine.instance.leavePosition': { kind: 'request', roles: UI, params: claimParams },
  // 改额度（#1479，ADR 0042）：额度由服务存、服务校验。收紧立刻生效，放宽进冷却（0021）；界面对放宽要先确认。
  'engine.instance.setBudget': {
    kind: 'request',
    roles: UI,
    params: z.object({ id: instanceId, budget: instanceBudgetSchema }).strict(),
  },
  // 确认冷却到了的放宽（0021 的第二次确认）：服务检查冷却与作废。
  'engine.instance.confirmBudget': { kind: 'request', roles: UI, params: z.object({ id: instanceId }).strict() },
  'engine.instance.setParams': {
    kind: 'request',
    roles: UI,
    params: z.object({ id: instanceId, params: paramValues }).strict(),
  },
  // 删实例：只删已停止的、从面板挂上的实例（配置文件里的由引擎拒，写明去改配置）。
  'engine.instance.remove': { kind: 'request', roles: UI, params: instanceCommandParams },
  // 挂策略的表单要的：引擎能挂哪些策略、每个的参数 schema、节点的账户与能交易的品种。只读。
  'engine.catalog': { kind: 'request', roles: UI, params: z.object({}).strict() },
  // 挂策略：服务按最近一次 catalog 先查（checkCreate），过了转给引擎；引擎在运行中的节点上登记启动，新实例随后几帧出现。额度由服务存。
  'engine.instance.create': { kind: 'request', roles: UI, params: engineCreateSchema },
} as const

/** 不带参数值的实例指令：op 名 → 桥上的指令名（桥的 type 是 `instance.<指令>`）。 */
export const ENGINE_INSTANCE_OPS = {
  'engine.instance.pause': 'pause',
  'engine.instance.stopEntries': 'stop_entries',
  'engine.instance.resume': 'resume',
  'engine.instance.stop': 'stop',
  'engine.instance.remove': 'remove',
} as const
export type EngineInstanceCommand = (typeof ENGINE_INSTANCE_OPS)[keyof typeof ENGINE_INSTANCE_OPS]

/** 认领指令单列：它们要带仓位，走不了上面只带实例号的那条路。 */
export const ENGINE_CLAIM_OPS = {
  'engine.instance.adoptPosition': 'adopt_position',
  'engine.instance.leavePosition': 'leave_position',
} as const
export type EngineClaimCommand = (typeof ENGINE_CLAIM_OPS)[keyof typeof ENGINE_CLAIM_OPS]

export type EngineOpName = keyof typeof ENGINE_OPS
export type EngineOpInput<Op extends EngineOpName> = z.input<(typeof ENGINE_OPS)[Op]['params']>
export const isEngineOp = (name: string): name is EngineOpName => Object.hasOwn(ENGINE_OPS, name)
export const engineRoleAllows = (role: Role, op: EngineOpName): boolean =>
  (ENGINE_OPS[op].roles as readonly Role[]).includes(role)

// ---- 桥的帧（snake_case，照 Nautilus）→ 我们的形状 ----

/**
 * 引擎的十进制写法换成普通写法：k-atana 的数来自 Python 的 Decimal.normalize()，整数会写成指数（100 是 "1E+2"、45720 是 "4.572E+4"），
 * 界面与台账只认普通十进制（BigInt 相减、台账的 parseDec）。只挪小数点、补零，不经浮点；不是这种写法的原样返回（由用到它的地方判）。
 */
export function plainDecimal(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text)
  if (!match) return text
  const [, sign, whole, fraction = '', power] = match
  const digits = `${whole}${fraction}`
  const point = whole.length + Number(power)
  const padded = point <= 0 ? `${'0'.repeat(1 - point)}${digits}` : digits.padEnd(point, '0')
  const at = Math.max(point, 1)
  const int = padded.slice(0, at).replace(/^0+(?=\d)/, '')
  const frac = padded.slice(at).replace(/0+$/, '')
  const out = frac ? `${int}.${frac}` : int
  return sign && /[1-9]/.test(out) ? `-${out}` : out
}

const num = z.string().max(64).transform(plainDecimal)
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

// 策略对最近一根 K 线的决定（k-atana#3839）：没下单看 reason。后面的数因策略和原因而异，引擎给什么带什么。
const decisionSchema = z.object({
  bar_ts: ms,
  reason: name,
  closes: z.number().optional(),
  needed: z.number().optional(),
  weight: z.number().optional(),
  target_qty: z.string().optional(),
  position_qty: z.string().optional(),
  close: z.string().optional(),
  upper: z.string().optional(),
  lower: z.string().optional(),
})

export type EngineDecision = z.output<typeof decisionSchema>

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
    // null 是还没评估过；旧引擎不带这个键。
    decision: decisionSchema.nullable().optional(),
  })
  .transform((s) => ({
    ...(s.decision === undefined ? {} : { decision: s.decision }),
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

const paramsSchemaField = z.unknown().transform((value, ctx): ParamsSchema => {
  const checked = parseParamsSchema(value)
  if (checked.ok) return checked.schema
  for (const message of checked.errors) ctx.addIssue({ code: 'custom', message })
  return z.NEVER
})

// 实例（ADR 0042 第 2 条，#1475）：一份策略库条目加账户、品种、参数。额度由服务存和校验，不在桥的帧里。
export const ENGINE_INSTANCE_STATES = [
  'running',
  'paused',
  'entries_stopped',
  'risk_paused',
  'stopped',
  'error',
] as const
export type EngineInstanceState = (typeof ENGINE_INSTANCE_STATES)[number]

const instanceSchema = z
  .object({
    id: instanceId,
    catalog_id: name,
    catalog_version: name,
    account: name,
    symbols: z.array(name).max(100),
    params: z.record(z.string().max(128), z.unknown()),
    state: z.enum(ENGINE_INSTANCE_STATES),
    // 今天（UTC 日）的成交笔数与盈亏（计价币，隔夜仓不计；k-atana snapshot._today）；旧引擎不带是 null。
    fills_today: z.number().int().nonnegative().nullable().default(null),
    pnl_today: optionalNum.default(null),
    // 认不出来源、等用户回答归谁的仓（k-atana #3862）：没有是空数组，已停止的实例和旧引擎不带这个键。数量带方向，空头为负。
    unclaimed: z
      .array(
        z
          // account / live：旧引擎不带，界面按实盘说。
          .object({
            instrument_id: name,
            quantity: num,
            avg_price: num,
            account: name.optional(),
            live: z.boolean().optional(),
          })
          .transform((u) => ({
            instrumentId: u.instrument_id,
            quantity: u.quantity,
            avgPrice: u.avg_price,
            ...(u.account === undefined ? {} : { account: u.account }),
            ...(u.live === undefined ? {} : { live: u.live }),
          })),
      )
      .max(100)
      .optional(),
  })
  .transform((i) => ({
    id: i.id,
    catalogId: i.catalog_id,
    catalogVersion: i.catalog_version,
    account: i.account,
    symbols: i.symbols,
    params: i.params,
    state: i.state,
    fillsToday: i.fills_today,
    pnlToday: i.pnl_today,
    ...(i.unclaimed ? { unclaimed: i.unclaimed } : {}),
  }))

// 策略碰的品种的规格：订单、成交、持仓的数量是它的单位（OKX 永续是张），乘 multiplier 才是基础币。
const instrumentSpecSchema = z
  .object({ instrument_id: name, multiplier: num, price_increment: num, size_increment: num })
  .transform((i) => ({
    instrumentId: i.instrument_id,
    multiplier: i.multiplier,
    priceIncrement: i.price_increment,
    sizeIncrement: i.size_increment,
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
    // 参数 schema（JSON Schema 的子集，engine-params.ts）：界面按它生成表单，服务按它校验 setParams。不在子集里的整帧不收。
    params_schema: paramsSchemaField,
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
    paramsSchema: c.params_schema,
    path: c.path,
  }))

// 人工干预记录（#708，k-atana #220 的干预日志 interventions.jsonl 的一行）：停止、恢复、改配置这些人做的事，谁做的、为什么。
// 现在的引擎只把它写进自己的 JSONL、快照里不带；带了才显示，不带界面写「引擎未提供」，不在面板一侧自己造。
// recorded_at 引擎写 ISO 8601（datetime.isoformat()），也收 UTC 毫秒；读不出的时间是 null。action、source 是引擎的词，不收窄成枚举。
// outcome（#1261，k-atana #965）：这次干预的结果，requested 已请求（停止发出去了、引擎回执说收到）、failed 失败、succeeded 成功；
// 旧引擎不带，缺省按 succeeded（k-atana interventions.py 的默认值）。同 action，是引擎的词，不收窄成枚举，认不得的界面原样写。
const interventionSchema = z
  .object({
    recorded_at: z.union([ms, z.string().max(64)]),
    action: name,
    source: name,
    reason: z.string().max(2000),
    outcome: name.optional(),
  })
  .transform((i) => {
    const at = typeof i.recorded_at === 'number' ? i.recorded_at : Date.parse(i.recorded_at)
    return {
      recordedAt: Number.isFinite(at) ? at : null,
      action: i.action,
      source: i.source,
      reason: i.reason,
      outcome: i.outcome ?? 'succeeded',
    }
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
        // 旧引擎不带这两个键。
        limits: z.partialRecord(z.enum(ENGINE_LIMIT_FIELDS), engineLimitValue).optional(),
        limits_pending: z
          .partialRecord(
            z.enum(ENGINE_LIMIT_FIELDS),
            z.object({ value: engineLimitValue, confirmable_at: z.string().max(64), expires_at: z.string().max(64) }),
          )
          .optional(),
        limits_editable: z.boolean().optional(),
        // 引擎这个账户的 uid（配置声明了子账户或启动方交来才有）：认手动单归不归它管。不显示、不记日志。
        account_uid: z.string().max(128).nullable().optional(),
        real_money: z.boolean().optional(),
        // 回撤闸（k-atana#3763）：两条线是账户回撤的百分数；missing 非空就是没有闸。老引擎不带。
        drawdown_gate: z
          .object({
            warn_pct: num.nullable(),
            stop_pct: num.nullable(),
            missing: z.array(z.string().max(2000)).max(50),
            // 当前状态 ok / warn / stopped / unknown；不认识的词当 unknown，别让整帧被丢掉。
            status: z.enum(['ok', 'warn', 'stopped', 'unknown']).catch('unknown').optional(),
            drawdown_pct: num.nullable().optional(),
            peak_equity: num.nullable().optional(),
            equity: num.nullable().optional(),
            currency: name.nullable().optional(),
            /** 判定时间，UTC 毫秒。 */
            at: ms.nullable().optional(),
          })
          .nullable()
          .optional(),
      })
      .passthrough(),
    account: z.object({
      account_id: name.nullable(),
      balances: z.array(z.object({ currency: name, total: num, free: num, locked: num })).max(100),
    }),
    strategies: z.array(strategySchema).max(100),
    catalog: z.array(catalogEntrySchema).max(500).default([]),
    instances: z.array(instanceSchema).max(200),
    instruments: z.array(instrumentSpecSchema).max(500).default([]),
    orders: z.array(orderSchema).max(5000),
    fills: z.array(fillSchema).max(5000),
    fills_total: z.number().int().nonnegative().optional(),
    fills_truncated: z.boolean().optional(),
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
      ...(s.engine.account_uid ? { accountUid: s.engine.account_uid } : {}),
      ts: s.engine.ts,
      ...(s.engine.limits
        ? {
            limits: s.engine.limits,
            limitsPending: s.engine.limits_pending ?? {},
            limitsEditable: s.engine.limits_editable ?? false,
            // 缺了按实盘：宁可多确认一次，也不能把真钱账户说成「立即生效」。
            realMoney: s.engine.real_money ?? true,
          }
        : {}),
      ...(s.engine.drawdown_gate
        ? {
            drawdownGate: {
              warnPct: s.engine.drawdown_gate.warn_pct,
              stopPct: s.engine.drawdown_gate.stop_pct,
              missing: s.engine.drawdown_gate.missing,
              status: s.engine.drawdown_gate.status ?? null,
              drawdownPct: s.engine.drawdown_gate.drawdown_pct ?? null,
              peakEquity: s.engine.drawdown_gate.peak_equity ?? null,
              equity: s.engine.drawdown_gate.equity ?? null,
              currency: s.engine.drawdown_gate.currency ?? null,
              at: s.engine.drawdown_gate.at ?? null,
            },
          }
        : {}),
    },
    account: { accountId: s.account.account_id, balances: s.account.balances },
    strategies: s.strategies,
    catalog: s.catalog,
    instances: s.instances,
    instruments: s.instruments,
    orders: s.orders,
    fills: s.fills,
    /** 引擎认得的成交总数；旧引擎不报是 null。 */
    fillsTotal: s.fills_total ?? null,
    /** fills 不是全部历史（更早的要用 fills 分页请求取）；旧引擎不报按没截断。 */
    fillsTruncated: s.fills_truncated ?? false,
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
export type EngineInstance = EngineSnapshot['instances'][number]
export type EngineIntervention = NonNullable<EngineSnapshot['interventions']>[number]

/** 桥对指令的回执；实例的指令把 id 原样带回（服务按 cmd 加 id 对回执）。 */
// 回执不查版本：停止是安全路径，v1 的引擎回的 {v:1, cmd:'stop'} 也要收，不然交易锁会误报「引擎未确认停止」。
export const engineAckSchema = z.object({
  v: z.number().int(),
  type: z.literal('ack'),
  cmd: z.enum([
    'stop',
    'limits.set',
    'limits.confirm',
    'limits.cancel',
    'limits.check',
    'instance.pause',
    'instance.stop_entries',
    'instance.resume',
    'instance.stop',
    'instance.set_params',
    'instance.create',
    'instance.remove',
    'instance.adopt_position',
    'instance.leave_position',
  ]),
  id: name.optional(),
  request_id: name.optional(),
  /** instance.create 成功时：新实例在节点里的编号（如 Trend-td_btc）；id 是请求里的实例名。 */
  instance: name.optional(),
  ok: z.boolean(),
  message: z.string().max(2000).optional(),
})

// fills 分页请求 {"type":"fills","after","limit"} 的回答：引擎全部成交按 (ts_event, trade_id) 从旧到新的一页；next 为 null 是到头了。
export const ENGINE_FILLS_PAGE = 1000
export const engineFillsFrameSchema = z
  .object({
    v: z.literal(ENGINE_BRIDGE_VERSION),
    type: z.literal('fills'),
    fills: z.array(fillSchema).max(ENGINE_FILLS_PAGE),
    after: z.number().int().nonnegative(),
    next: z.number().int().nonnegative().nullable(),
    total: z.number().int().nonnegative(),
  })
  .transform((frame) => ({ fills: frame.fills, after: frame.after, next: frame.next, total: frame.total }))
export type EngineFillsPage = z.output<typeof engineFillsFrameSchema>

// 挂策略的表单数据（桥的 catalog 帧，k-atana attach.catalog_reply）：引擎策略能不能挂、表单 schema、节点的账户与品种。
export const engineCatalogFrameSchema = z
  .object({
    v: z.literal(ENGINE_BRIDGE_VERSION),
    type: z.literal('catalog'),
    strategies: z
      .array(
        z.object({
          id: name,
          name: z.string().max(200),
          version: name,
          status: name,
          markets: z.array(name).max(20),
          summary: z.string().max(2000),
          params_schema: paramsSchemaField,
          instrument_param: name.nullable(),
          attachable: z.boolean(),
          reason: z.string().max(2000).optional(),
        }),
      )
      .max(500),
    venues: z
      .array(
        z.object({
          account: z.string().max(128),
          exec: name,
          venue: name,
          market: name,
          instruments: z.array(name).max(20_000),
        }),
      )
      .max(20),
  })
  .transform((frame) => ({
    strategies: frame.strategies.map((item) => ({
      id: item.id,
      name: item.name,
      version: item.version,
      status: item.status,
      markets: item.markets,
      summary: item.summary,
      paramsSchema: item.params_schema,
      instrumentParam: item.instrument_param,
      attachable: item.attachable,
      reason: item.reason ?? null,
    })),
    venues: frame.venues,
  }))
export type EngineAttachCatalog = z.output<typeof engineCatalogFrameSchema>
export type EngineAttachable = EngineAttachCatalog['strategies'][number]

export type EngineCatalogResult = { ok: true; catalog: EngineAttachCatalog } | { ok: false; message: string }
/** 挂策略的结果：成功带新实例的编号；服务自己拦下的带 invalid（没转发给引擎）。 */
export type EngineCreateResult =
  | { ok: true; id: string; budget?: EngineBudgetResult }
  | { ok: false; message: string; error?: 'invalid'; fields?: Record<string, string> }

/**
 * 挂策略转发之前的检查（纯函数，服务用最近一次 catalog 调它；界面也用它在提交前标字段）：
 * 策略能挂、实例名合规、品种在节点的品种里、账户对得上、参数合它那份 schema（只发改了的、已知的键）。
 * 过了返回 null；不过返回按字段的错误（键是参数名，或 name / instrument / account / catalogId）。
 */
export function checkCreate(catalog: EngineAttachCatalog, input: EngineCreateInput): Record<string, string> | null {
  const errors: Record<string, string> = {}
  const entry = catalog.strategies.find((item) => item.id === input.catalogId)
  if (!entry) return { catalogId: `no strategy "${input.catalogId}" in the engine catalog` }
  if (!entry.attachable) return { catalogId: entry.reason ?? `strategy "${input.catalogId}" cannot be attached here` }
  if (!ENGINE_INSTANCE_NAME.test(input.name)) errors.name = 'letters, digits and underscores, 1-20 characters'
  const venue = catalog.venues[0]
  if (input.account !== undefined && venue && input.account !== venue.account)
    errors.account = `the engine only has account "${venue.account}"`
  if (entry.instrumentParam === null && input.instrument !== undefined)
    errors.instrument = 'this strategy names its instruments in its parameters'
  if (entry.instrumentParam !== null) {
    if (!input.instrument) errors.instrument = 'pick an instrument'
    else if (venue && !venue.instruments.includes(input.instrument))
      errors.instrument = `"${input.instrument}" is not tradable on this engine`
  }
  const params = { ...input.params }
  if (entry.instrumentParam) delete params[entry.instrumentParam]
  const checked = checkParams(entry.paramsSchema, params)
  if (!checked.ok)
    for (const line of checked.errors) {
      const at = line.indexOf(': ')
      errors[at > 0 ? line.slice(0, at) : 'params'] = at > 0 ? line.slice(at + 2) : line
    }
  return Object.keys(errors).length > 0 ? errors : null
}

// ---- 服务推给界面的 ----

/** engine.watch 推的元素：服务和桥的连接状态 + 最近一帧快照。 */
export type EngineView = {
  /** connecting 正在连（含断线后重连）；connected 连着；off 本机服务没配引擎。 */
  link: 'connecting' | 'connected' | 'off'
  url: string
  /** 连不上、帧不对时的原因。 */
  message?: string
  /** 引擎的帧不是我们要的桥协议版本（例如还在 v1）：界面写明要升级，不当成通用的「帧不对」。收到合格的帧后清掉。 */
  protocolMismatch?: { engine: number; required: number }
  /** 最近一帧；从没收到过是 null。断线后保留最后一帧，界面按 receivedAt 标「过时」。 */
  snapshot: EngineSnapshot | null
  /** 每个实例的额度、待生效的放宽、眼下的回撤、风控暂停（服务存和算的，不是引擎发来的）；按实例 id。 */
  budgets: Record<string, EngineBudgetState>
  /**
   * 交易锁锁上时服务叫引擎整台停止的回执（ADR 0042 第 4 条；发停止的只有服务，0029）：ok 是引擎确认了；失败时 message 是原因。
   * 界面据此在锁牌子上写「引擎未确认停止」。没有（从没锁过、本机服务没配引擎）时不带；下一次锁上时先清掉再重发。
   */
  lockStop?: { at: number; ok: boolean; message?: string }
  /** 被网关拒了的引擎单，最近的在前，最多 50 条（#1490）；从没拒过不带。 */
  orderRejects?: EngineOrderRejectRecord[]
  /** 每个账户的额度和回撤线是下单前拦（账户的下单经网关）还是事后守（专用账户模式）；按引擎说的账户名（#1490）。 */
  accountGuards?: Record<string, EngineGuardMode>
  /** 收到最近一帧的时刻（服务的墙钟）。 */
  receivedAt: number | null
}

export type EngineStopResult = { ok: true } | { ok: false; message: string }
/** 改限额、取消待生效的结果：成功时引擎也可能带一句话（比如几点才生效），原样显示。 */
export type EngineLimitsResult = { ok: true; message?: string } | { ok: false; message: string }
/** 实例指令的结果：交易锁锁着时恢复由服务拒（trading_locked，#1494），不转发给引擎。 */
export type EngineInstanceResult = EngineStopResult | { ok: false; error: 'trading_locked'; message: string }

/** setParams 的结果：引擎的回执，或服务自己拦下的（没有转发）。 */
export type EngineSetParamsResult =
  | EngineStopResult
  | { ok: false; error: 'not_paused' | 'invalid_params'; message: string }

/**
 * setParams 转发之前的两道检查（纯函数，服务用最后一帧调它）：实例要在 paused，参数要符合它那份策略库条目的 params_schema。
 * 不过就返回要回给界面的失败，过了返回 null。找不到实例或帧还没来，当作「确认不了在 paused」。
 */
export function checkSetParams(
  snapshot: EngineSnapshot | null,
  id: string,
  params: Record<string, unknown>,
): Extract<EngineSetParamsResult, { error: string }> | null {
  const instance = snapshot?.instances.find((item) => item.id === id)
  if (!instance)
    return {
      ok: false,
      error: 'not_paused',
      message: `cannot confirm instance "${id}" is paused: no such instance in the latest frame`,
    }
  if (instance.state !== 'paused')
    return {
      ok: false,
      error: 'not_paused',
      message: `instance "${id}" is ${instance.state}; pause it before changing its parameters`,
    }
  const entry = snapshot?.catalog.find(
    (item) => item.id === instance.catalogId && item.version === instance.catalogVersion,
  )
  if (!entry)
    return {
      ok: false,
      error: 'invalid_params',
      message: `no catalog entry ${instance.catalogId}@${instance.catalogVersion} to validate against`,
    }
  const checked = checkParams(entry.paramsSchema, params)
  return checked.ok ? null : { ok: false, error: 'invalid_params', message: checked.errors.join('; ') }
}

/** 引擎这一族 op 在服务一侧的处理（ChannelServer 调它；实现在 packages/service/src/engines/）。 */
export type EngineHost = {
  watch(push: (view: EngineView) => void): () => void
  /** reason：人填的停止原因（已去空白，空的是 undefined）。 */
  stop(reason?: string): Promise<EngineStopResult>
  /** 实例的暂停、只停开仓、恢复、停止（reason 同上）；交易锁锁着时恢复回 trading_locked，不发给引擎。 */
  instance(command: EngineInstanceCommand, id: string, reason?: string): Promise<EngineInstanceResult>
  /** 回答认不出来源的仓：positions 是用户看到的那一份，原样转给引擎。 */
  claim(
    command: EngineClaimCommand,
    id: string,
    positions: readonly EngineClaimPosition[],
  ): Promise<EngineInstanceResult>
  /** 改参数：服务先检查（checkSetParams），不过不转发。 */
  setParams(id: string, params: Record<string, unknown>): Promise<EngineSetParamsResult>
  /** 改节点限额；放宽要 confirmed（用户在确认框点过）。 */
  setLimits(
    values: EngineLimitValues,
    confirmed: boolean,
    expected: EngineLimitValues | undefined,
    reason: string,
  ): Promise<EngineLimitsResult>
  /** 真钱账户：冷却满了的放宽再确认一次才生效。 */
  confirmLimits(fields: EngineLimitField[], expected: EngineLimitValues): Promise<EngineLimitsResult>
  /** 取消还在冷却的放宽；不给 fields 是全部。 */
  cancelLimits(fields?: EngineLimitField[]): Promise<EngineLimitsResult>
  /** 挂策略的表单数据（问引擎的 catalog）。 */
  catalog(): Promise<EngineCatalogResult>
  /** 挂策略：服务先检查（checkCreate），过了转给引擎；成功且带了额度就存下额度。 */
  create(input: EngineCreateInput): Promise<EngineCreateResult>
  /** 桥收到引擎的下单意图时交给谁（入口接线时装上，#1490）；没装就回拒。 */
  attachOrders?(gateway: EngineOrderGateway): void
  /** 改额度：服务自己存和校验，不经引擎。 */
  setBudget(id: string, budget: InstanceBudget): Promise<EngineBudgetResult>
  /** 确认待生效的放宽（冷却到了才行）。 */
  confirmBudget(id: string): Promise<EngineBudgetResult>
  /**
   * 全局交易锁锁上了（交易模块调）：对每个还在交易的实例发 instance.pause，原因写「交易锁」，再发整台 stop（#708 的行为照旧）。
   * 解锁不恢复。发不出去的不抛错（引擎不在时界面那边的「引擎未确认停止」牌子照旧说明）。
   */
  tradeLocked(): Promise<void>
}

/** 桥还活着吗：连着，而且最近 ENGINE_STALE_MS 内收到过一帧。 */
export const engineFresh = (view: EngineView, now: number): boolean =>
  view.link === 'connected' && view.receivedAt !== null && now - view.receivedAt <= ENGINE_STALE_MS

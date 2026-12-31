// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { engineAmountSchema } from './engine-amount.ts'
import { checkParams, parseParamsSchema, type ParamsSchema } from './engine-params.ts'
import type { EngineGuardMode, EngineOrderGateway, EngineOrderRejectRecord } from './engine-orders.ts'
import type { EngineHistory } from './engine-history.ts'
import { launchRecordSchema, type LaunchRecord } from './engine-launch.ts'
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
const ms = z.number().int().nonnegative()
/** 引擎的锁里界面有专门叫法的（k-atana#3831，快照 engine.locks）；引擎会多出新的锁，不认识的照样收、照样算锁着。 */
export const ENGINE_LOCK_KINDS = ['drawdown', 'halt', 'daily_loss', 'loss_streak'] as const
const lockKind = z.string().min(1).max(128)
/** 引擎写给人看的话最长收多少字符：超了截断加省略号，不让整帧、整条回执被丢掉。 */
export const ENGINE_PROSE_MAX = 2000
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

const amount = engineAmountSchema

/** 实例自己能设的三项上限（k-atana INSTANCE_CAP_FIELDS）：我们的名字 → 桥上的名字。引擎存、守、判放宽，面板不存。 */
export const ENGINE_CAP_WIRE = {
  maxNotional: 'max_notional',
  maxPositionNotional: 'max_position_notional',
  drawdownStop: 'drawdown_stop',
} as const
export type EngineCapField = keyof typeof ENGINE_CAP_WIRE
export const ENGINE_CAP_FIELDS = Object.keys(ENGINE_CAP_WIRE) as EngineCapField[]
/**
 * 实例的出场设置（k-atana#3881）：连亏暂停（两项一起设、一起撤）、持仓超时、分批止盈。同样由引擎存、守、判放宽。
 * 成交额名次 volume_top（"N:品种,品种,…"）管的是开仓，走同一套存取和确认，也在这张表里。
 * 快照里不带这个键的是旧引擎，它会把 instance.create 里不认识的键悄悄丢掉。
 */
export const ENGINE_EXIT_WIRE = {
  maxConsecutiveLosses: 'max_consecutive_losses',
  lossPauseMinutes: 'loss_pause_minutes',
  maxHoldMinutes: 'max_hold_minutes',
  takeProfitSteps: 'take_profit_steps',
  volumeTop: 'volume_top',
} as const
export type EngineExitField = keyof typeof ENGINE_EXIT_WIRE
export const ENGINE_EXIT_FIELDS = Object.keys(ENGINE_EXIT_WIRE) as EngineExitField[]
export const ENGINE_LIMIT_WIRE = { ...ENGINE_CAP_WIRE, ...ENGINE_EXIT_WIRE }
export type EngineLimitField = EngineCapField | EngineExitField
export const ENGINE_LIMIT_FIELDS: readonly EngineLimitField[] = [...ENGINE_CAP_FIELDS, ...ENGINE_EXIT_FIELDS]
/** 正整数（笔数、分钟）与分批止盈的写法 "盈利比例:卖出比例,…"；大小和顺序对不对由引擎判。 */
const count = z.string().regex(/^[1-9]\d{0,8}$/, 'must be a positive integer')
const steps = z.string().min(3).max(512)
/**
 * 出场设置这类文字值的长度上限。成交额名次的长度随候选个数走（30 个就过 512），
 * 指令、快照（own_limits、limits_pending）和本机存档共用这一个，哪一处更短都会读不回来。
 */
export const ENGINE_TEXT_MAX = 20_000
// 写法由引擎查（risk.parse_volume_top）。
const volumeTop = z.string().min(3).max(ENGINE_TEXT_MAX)
const exitShape = {
  maxConsecutiveLosses: count.optional(),
  lossPauseMinutes: count.optional(),
  maxHoldMinutes: count.optional(),
  takeProfitSteps: steps.optional(),
  volumeTop: volumeTop.optional(),
}
/** 发给 instance.limits 的值：出场设置的 null 是撤掉。 */
export type EngineLimitValues = Partial<Record<Exclude<EngineCapField, 'drawdownStop'>, string>> &
  Partial<Record<EngineExitField | 'drawdownStop', string | null>>
/** 快照里实例自己的设置；出场的键缺着是引擎不认识这一项。 */
export type EngineOwnLimits = Record<EngineCapField, string | null> & Partial<Record<EngineExitField, string | null>>
const limitField = z.enum([
  'maxNotional',
  'maxPositionNotional',
  'drawdownStop',
  'maxConsecutiveLosses',
  'lossPauseMinutes',
  'maxHoldMinutes',
  'takeProfitSteps',
  'volumeTop',
])
const limitValues = z
  .object({
    maxNotional: amount.optional(),
    maxPositionNotional: amount.optional(),
    // null 是撤掉回撤线
    drawdownStop: amount.nullable().optional(),
    maxConsecutiveLosses: count.nullable().optional(),
    lossPauseMinutes: count.nullable().optional(),
    maxHoldMinutes: count.nullable().optional(),
    takeProfitSteps: steps.nullable().optional(),
    volumeTop: volumeTop.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), 'give at least one limit')

/** 启动前预估（桥的 preview）：不挂实例、不下单。 */
export const enginePreviewSchema = z
  .object({
    catalogId: z.string().min(1).max(128),
    instrument: z.string().min(1).max(128).optional(),
    params: paramValues,
    maxNotional: amount.optional(),
    maxPositionNotional: amount.optional(),
  })
  .strict()
export type EnginePreviewInput = z.input<typeof enginePreviewSchema>

/** 改实例上限（instance.limits）：放宽要 confirmed 加用户看到的现值 expected。 */
export type EngineLimitsInput = {
  values: EngineLimitValues
  confirmed: boolean
  expected?: EngineLimitValues | undefined
  reason?: string | undefined
}

/** 改计划价（instance.set_plan_levels）：只带要改的项。 */
export type EnginePlanLevelsInput = {
  stop?: string | undefined
  /** null：撤掉止盈单；不带：不动。 */
  takeProfit?: string | null | undefined
  confirmed: boolean
}

/**
 * ok 只认引擎的回执。loosens 是会放宽的字段（带了它就要用户确认后带 confirmed 再发，认不认得出都一样）；
 * unanswered：发出去了没等到回执，改没改成不知道。
 * outcome（k-atana#4132）：refused 什么都没改；partial 只改成一项；unsaved 场上改了没记账；unconfirmed 不知道。
 * refused 不保证原单还在。没带 outcome 或认不得都按没确认改成。
 */
export type EnginePlanLevelsResult =
  | { ok: true; message?: string }
  | { ok: false; message: string; outcome?: string; loosens?: string[]; error?: 'trading_locked'; unanswered?: true }

/** 挂策略（k-atana attach.py）：策略库编号、实例名、品种（策略有单独的品种参数时）、账户、参数、可选的额度。 */
export const engineCreateSchema = z
  .object({
    catalogId: z.string().min(1).max(128),
    name: z.string().regex(ENGINE_INSTANCE_NAME, 'letters, digits and underscores, 1-20 characters'),
    instrument: z.string().min(1).max(128).optional(),
    account: z.string().min(1).max(128).optional(),
    params: paramValues,
    // 实例自己的单笔与持仓名义上限、回撤线（账户计价币金额），随 instance.create 交给引擎。
    maxNotional: amount.optional(),
    maxPositionNotional: amount.optional(),
    drawdownStop: amount.optional(),
    // 出场设置，同样随 instance.create 交给引擎。
    ...exitShape,
    // 从回测启动时带着的凭据：服务存，不发给引擎。
    launch: launchRecordSchema.optional(),
  })
  .strict()
export type EngineCreateInput = z.input<typeof engineCreateSchema>

export const ENGINE_OPS = {
  // 引擎的现状：先推一次，之后每收到桥的一帧、或服务和桥的连接变了就推。只读。
  'engine.watch': { kind: 'stream', roles: UI, params: z.object({}).strict() },
  // 运行记录：[from, to]（UTC 毫秒）里引擎和各实例的状态变化，服务从连上引擎起记（wire/engine-history.ts）。只读。
  'engine.history': { kind: 'request', roles: UI, params: z.object({ from: ms, to: ms }).strict() },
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
  // 平仓并停止（k-atana#3764）：平掉快照 own_positions 列的仓、撤干净挂单后停实例。回执 ok 只是受理。
  // 没有专门的状态：平仓中是 entries_stopped，平完 stopped；进度和原因在 note，界面原样显示、不从文字里推状态。
  'engine.instance.closeStop': { kind: 'request', roles: UI, params: instanceCommandParams },
  // 认不出来源的旧仓（k-atana #3848）：是策略的就接管，是用户自己的就别动。没有待认领的、和场上不一致的由引擎拒，原因原样带回。
  'engine.instance.adoptPosition': { kind: 'request', roles: UI, params: claimParams },
  'engine.instance.leavePosition': { kind: 'request', roles: UI, params: claimParams },
  'engine.instance.setParams': {
    kind: 'request',
    roles: UI,
    params: z.object({ id: instanceId, params: paramValues }).strict(),
  },
  // 实例自己的单笔与持仓名义上限（k-atana instance.limits）：引擎判放宽、记冷却、写回配置；面板只转发，现值看快照。
  'engine.instance.setLimits': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        id: instanceId,
        values: limitValues,
        confirmed: z.boolean(),
        expected: limitValues.optional(),
        reason: z.string().max(ENGINE_STOP_REASON_MAX).optional(),
      })
      .strict(),
  },
  'engine.instance.confirmLimits': {
    kind: 'request',
    roles: UI,
    params: z.object({ id: instanceId, fields: z.array(limitField).min(1).max(7), expected: limitValues }).strict(),
  },
  'engine.instance.cancelLimits': {
    kind: 'request',
    roles: UI,
    params: z.object({ id: instanceId, fields: z.array(limitField).min(1).max(7).optional() }).strict(),
  },
  // 改计划持仓的止损、止盈价（k-atana#4104，接口暂定）：stop 不带是不动；takeProfit 不带是不动，null 是撤掉止盈单。
  // 放不放宽由引擎判；面板只转发。
  'engine.instance.setPlanLevels': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        id: instanceId,
        stop: amount.optional(),
        takeProfit: amount.nullable().optional(),
        confirmed: z.boolean(),
      })
      .strict(),
  },
  'engine.preview': { kind: 'request', roles: UI, params: enginePreviewSchema },
  // 删实例：只删已停止的、从面板挂上的实例（配置文件里的由引擎拒，写明去改配置）。
  'engine.instance.remove': { kind: 'request', roles: UI, params: instanceCommandParams },
  // 解一把锁：token 是人确认时看到的那一版，引擎对不上就拒。halt 与 daily_loss 的 id 是 null。
  // 账户回撤闸（k-atana#4097）：引擎判放宽、写回工作区配置；面板只转发，现值看快照。百分数原样带，引擎自己校验。
  'engine.drawdownGate.set': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        enabled: z.boolean(),
        warnPct: z.string().max(32).optional(),
        stopPct: z.string().max(32).optional(),
        confirmed: z.boolean(),
        reason: z.string().max(ENGINE_STOP_REASON_MAX).optional(),
      })
      .strict(),
  },
  'engine.exception.resolve': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        id: z.string().min(1).max(128),
        token: z.string().min(1).max(128),
        reason: z.string().max(ENGINE_STOP_REASON_MAX).optional(),
      })
      .strict(),
  },
  'engine.lock.release': {
    kind: 'request',
    roles: UI,
    params: z
      .object({
        lock: lockKind,
        id: instanceId.nullable(),
        token: z.string().min(1).max(128),
        reason: z.string().max(ENGINE_STOP_REASON_MAX).optional(),
      })
      .strict(),
  },
  // 挂策略的表单要的：引擎能挂哪些策略、每个的参数 schema、节点的账户与能交易的品种。只读。
  'engine.catalog': { kind: 'request', roles: UI, params: z.object({}).strict() },
  // 能交易的品种按 24 小时成交额从大到小（桥的 market.volumes，k-atana#4157）。只读。
  'engine.volumes': { kind: 'request', roles: UI, params: z.object({}).strict() },
  // 挂策略：服务按最近一次 catalog 先查（checkCreate），过了转给引擎；引擎在运行中的节点上登记启动，新实例随后几帧出现。额度由服务存。
  'engine.instance.create': { kind: 'request', roles: UI, params: engineCreateSchema },
  // 启动前回测（k-atana#3755）：开通道就在本机起一次，跑完推一条结果；关通道就取消。不经引擎桥，不下单。
  'engine.backtest': {
    kind: 'stream',
    roles: UI,
    params: z
      .object({
        strategy: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/),
        instrument: z
          .string()
          .regex(/^[A-Z0-9][A-Z0-9_-]*\.[A-Z]+$/)
          .optional(),
        params: z.record(z.string(), z.unknown()),
      })
      .strict(),
  },
  // 读回测记录（k-atana#4060/#4061）：不给 run 列出全部，给了读那一次；grid 读参数扫描。引擎没开也能读。
  'engine.backtest.read': {
    kind: 'stream',
    roles: UI,
    params: z
      .object({
        run: z
          .string()
          .regex(/^[0-9a-f]{16}$/)
          .optional(),
        grid: z.literal(true).optional(),
      })
      .strict(),
  },
} as const
export type EngineBacktestInput = { strategy: string; instrument?: string; params: Record<string, unknown> }
/** 结果包原样（contracts/backtest/result.v1.schema.json），或失败原因原文。 */
export type EngineBacktestOutcome =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; message: string; code?: 'no_connection' | 'unsupported' }

/** 不带参数值的实例指令：op 名 → 桥上的指令名（桥的 type 是 `instance.<指令>`）。 */
export const ENGINE_INSTANCE_OPS = {
  'engine.instance.pause': 'pause',
  'engine.instance.stopEntries': 'stop_entries',
  'engine.instance.resume': 'resume',
  'engine.instance.stop': 'stop',
  'engine.instance.closeStop': 'close_stop',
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
// 给人看的话超长就截断：一个字段过长不能让整帧解析失败、整个面板没数据。标识符照旧按上限拒收。
const prose = (max: number) =>
  z.string().transform((value) => (value.length > max ? `${value.slice(0, max - 1)}…` : value))
const name = z.string().max(128)

/** 逐行读，读不懂的只丢那一行：只用在丢了不会让人以为更安全的地方。 */
const goodRows = <T extends z.ZodType>(row: T, max: number) =>
  z
    .array(z.unknown())
    .max(max)
    .transform((rows) =>
      rows.flatMap((item): z.output<T>[] => {
        const parsed = row.safeParse(item)
        return parsed.success ? [parsed.data] : []
      }),
    )

// 可选的策略执行回报。每版是含已发片的完整目标；修改只影响尚未发出的片，成交保留报单时的版本。
const planVersion = z.number().int().positive()
const planSlice = z
  .object({
    no: z.number().int().positive(),
    qty: engineAmountSchema,
    start: ms,
    end: ms,
    client_order_id: instanceId,
  })
  .transform(({ client_order_id, ...s }) => ({ ...s, clientOrderId: client_order_id }))
const planSnapshot = z
  .object({
    version: planVersion,
    effective_at: ms,
    start: ms,
    end: ms,
    total_qty: engineAmountSchema,
    limit: engineAmountSchema.optional(),
    slices: z.array(planSlice).min(1).max(1024),
  })
  .transform(({ effective_at, total_qty, ...s }) => ({ ...s, effectiveAt: effective_at, totalQty: total_qty }))
const executionPlanSchema = z
  .object({
    id: instanceId,
    account: instanceId,
    versions: z.array(planSnapshot).min(1).max(128),
    as_of: ms.optional(),
    duplicate_count: z.number().int().nonnegative().optional(),
    events: z
      .array(z.object({ at: ms, kind: z.enum(['pause', 'resume', 'limit']), reason: z.string().max(512) }))
      .max(512),
  })
  .transform(({ as_of, duplicate_count, ...plan }) => ({
    ...plan,
    ...(as_of != null ? { asOf: as_of } : {}),
    ...(duplicate_count != null ? { duplicateCount: duplicate_count } : {}),
  }))
export type EngineExecutionPlan = z.output<typeof executionPlanSchema>
export type EngineExecutionPlanFrame = z.input<typeof executionPlanSchema>

// 预测按版本在委托前冻结。数量、价格用订单单位，基点分项独立，不能拿实际成交倒推。
const preTradeSchema = z
  .object({
    account: instanceId,
    parent_client_id: instanceId,
    instrument: instanceId,
    side: z.enum(['BUY', 'SELL']),
    qty: engineAmountSchema,
    limit: engineAmountSchema,
    currency: instanceId,
    version: planVersion,
    at: ms,
    mid: engineAmountSchema,
    fee_bp: z.number().finite(),
    spread_bp: z.number().finite(),
    wait_bp: z.number().finite(),
    impact_bp: z.number().finite(),
  })
  .transform(({ parent_client_id, fee_bp, spread_bp, wait_bp, impact_bp, ...s }) => ({
    ...s,
    parentClientId: parent_client_id,
    feeBp: fee_bp,
    spreadBp: spread_bp,
    waitBp: wait_bp,
    impactBp: impact_bp,
  }))
export type EnginePreTrade = z.output<typeof preTradeSchema>
export type EnginePreTradeFrame = z.input<typeof preTradeSchema>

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
    // 可选回报。旧引擎只发 ts_last，不能把更新时间当成提交和确认时间。
    ts_submitted: ms.nullish().catch(undefined),
    ts_accepted: ms.nullish().catch(undefined),
    ts_rejected: ms.nullish().catch(undefined),
    parent_order_id: name.nullish().catch(undefined),
    reject_reason: z.string().max(512).nullish().catch(undefined),
    execution_plan: executionPlanSchema.nullish().catch(undefined),
    pre_trade: preTradeSchema.nullish().catch(undefined),
    plan_version: planVersion.nullish().catch(undefined),
    submit_mid: engineAmountSchema.nullish().catch(undefined),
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
    ...(o.ts_submitted != null ? { submittedAt: o.ts_submitted } : {}),
    ...(o.ts_accepted != null ? { ackAt: o.ts_accepted } : {}),
    ...(o.ts_rejected != null ? { rejectedAt: o.ts_rejected } : {}),
    ...(o.parent_order_id ? { parentClientId: o.parent_order_id } : {}),
    ...(o.reject_reason ? { rejectReason: o.reject_reason } : {}),
    ...(o.execution_plan ? { executionPlan: o.execution_plan } : {}),
    ...(o.pre_trade ? { preTrade: o.pre_trade } : {}),
    ...(o.plan_version != null ? { planVersion: o.plan_version } : {}),
    ...(o.submit_mid ? { submitMid: o.submit_mid } : {}),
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
    plan_version: planVersion.nullish().catch(undefined),
    received_at: ms.nullish().catch(undefined),
    before_mid: engineAmountSchema.nullish().catch(undefined),
    after_mid: engineAmountSchema.nullish().catch(undefined),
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
    ...(f.plan_version != null ? { planVersion: f.plan_version } : {}),
    ...(f.received_at != null ? { receivedAt: f.received_at } : {}),
    ...(f.before_mid ? { beforeMid: f.before_mid } : {}),
    ...(f.after_mid ? { afterMid: f.after_mid } : {}),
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
    // 浮盈按持仓算、带价的时间（k-atana#3782）；旧引擎不带这个字段，浮盈是品种合计。
    price_ts: ms.nullable().optional(),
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
    ...(p.price_ts !== undefined ? { priceTs: p.price_ts } : {}),
    tsOpened: p.ts_opened,
  }))

type WireCaps = {
  max_notional?: string | null | undefined
  max_position_notional?: string | null | undefined
  drawdown_stop?: string | null | undefined
  max_consecutive_losses?: string | null | undefined
  loss_pause_minutes?: string | null | undefined
  max_hold_minutes?: string | null | undefined
  take_profit_steps?: string | null | undefined
  volume_top?: string | null | undefined
}
const capsOf = (caps: WireCaps): EngineOwnLimits => ({
  maxNotional: caps.max_notional ?? null,
  maxPositionNotional: caps.max_position_notional ?? null,
  drawdownStop: caps.drawdown_stop ?? null,
  ...Object.fromEntries(
    ENGINE_EXIT_FIELDS.flatMap((field) => {
      const value = caps[ENGINE_EXIT_WIRE[field]]
      return value === undefined ? [] : [[field, value]]
    }),
  ),
})

// 快照里出场设置的写法：引擎给字符串，整数也收。
const exitValue = z
  .union([z.number().int(), z.string().max(ENGINE_TEXT_MAX)])
  .transform(String)
  .nullable()
  .optional()
const wireExitShape = {
  max_consecutive_losses: exitValue,
  loss_pause_minutes: exitValue,
  max_hold_minutes: exitValue,
  take_profit_steps: exitValue,
  volume_top: exitValue,
}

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

// 问模型的实例（k-atana#4180）最近的回答，从旧到新；action null 是没拿到，ordered null 是在途订单还没处理完。
const aiAnswerSchema = z
  .object({
    time: ms,
    bar_ts: ms,
    action: z.enum(['buy', 'sell', 'hold']).nullable(),
    ordered: z.boolean().nullable(),
    why: prose(ENGINE_PROSE_MAX).nullable(),
  })
  .transform(({ bar_ts, ...answer }) => ({ ...answer, barTs: bar_ts }))
export type EngineAiAnswer = z.output<typeof aiAnswerSchema>

const strategySchema = z
  .object({
    strategy_id: name,
    // 策略在等信号、手上没有计划时 plan_id 为 null、side 为 flat（引擎的趋势策略这类常驻策略）。
    plan_id: name.nullable(),
    instrument_id: name,
    // 不认识的方向写成 unknown，界面照「不知道」画，不当空仓。
    side: z.enum(['long', 'short', 'flat', 'unknown']).catch('unknown'),
    state: name,
    done: z.boolean(),
    entry_price: optionalNum,
    // 计划持仓眼下的止损、止盈价（k-atana#4104）：只有带仓位的计划实例非 null；旧引擎不带，读不懂当没带。
    plan_levels: z
      .object({ stop: optionalNum.optional(), take_profit: optionalNum.optional() })
      .nullable()
      .optional()
      .catch(undefined),
    stop_price: optionalNum,
    extreme: optionalNum,
    errors: z.array(prose(2000)).max(100),
    // 来自策略库的哪个策略、哪个版本（k-atana #197）；人写的开盘计划、或还不带这两个字段的引擎是 null。
    catalog_id: name.nullable().default(null),
    catalog_version: name.nullable().default(null),
    // 生效的单笔与持仓名义上限（节点级与实例级取紧）和策略挂不挂止损单；旧引擎不带。
    limits: z
      .object({
        max_notional: optionalNum,
        max_position_notional: optionalNum,
        drawdown_stop: optionalNum.optional(),
        ...wireExitShape,
      })
      .nullable()
      .optional(),
    places_stop: z.boolean().optional(),
    // 眼下能不能开仓；不能时 blocked_reason 是引擎的原话。旧引擎不带。
    can_open: z.boolean().optional(),
    blocked_reason: prose(ENGINE_PROSE_MAX).nullable().optional(),
    /** 止损价离现价百分之几。 */
    stop_distance_pct: optionalNum.optional(),
    data_feeds: z
      .array(
        z
          .object({
            waiting_for: prose(500),
            every_secs: z.number().nonnegative().nullable(),
            last_received_ms: ms.nullable(),
            ok: z.boolean(),
          })
          .transform((f) => ({
            waitingFor: f.waiting_for,
            everySecs: f.every_secs,
            lastReceivedMs: f.last_received_ms,
            ok: f.ok,
          })),
      )
      .max(100)
      .optional(),
    // null 是还没评估过；旧引擎不带这个键。
    decision: decisionSchema.nullable().optional().catch(undefined),
    // 没配 AI 的实例、旧引擎都不带。
    ai_answers: z.array(aiAnswerSchema).max(20).optional().catch(undefined),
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
    ...(s.plan_levels
      ? { planLevels: { stop: s.plan_levels.stop ?? null, takeProfit: s.plan_levels.take_profit ?? null } }
      : {}),
    extreme: s.extreme,
    errors: s.errors,
    ...(s.limits !== undefined ? { limits: s.limits && capsOf(s.limits) } : {}),
    ...(s.places_stop !== undefined ? { placesStop: s.places_stop } : {}),
    ...(s.can_open !== undefined ? { canOpen: s.can_open } : {}),
    ...(s.blocked_reason !== undefined ? { blockedReason: s.blocked_reason } : {}),
    ...(s.stop_distance_pct !== undefined ? { stopDistancePct: s.stop_distance_pct } : {}),
    ...(s.data_feeds ? { dataFeeds: s.data_feeds } : {}),
    ...(s.ai_answers ? { aiAnswers: s.ai_answers } : {}),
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
  'needs_setup',
  'risk_paused',
  'stopped',
  'error',
  // 引擎报了这里没有的状态：不当它在跑、也不当它停了，只留暂停和停止，不让恢复，服务照样看回撤。原词在 stateRaw。
  'unknown',
] as const
export type EngineInstanceState = (typeof ENGINE_INSTANCE_STATES)[number]
const knownState = (state: string): { state: EngineInstanceState; stateRaw?: string } =>
  state !== 'unknown' && (ENGINE_INSTANCE_STATES as readonly string[]).includes(state)
    ? { state: state as EngineInstanceState }
    : { state: 'unknown', stateRaw: state }

// 按结算币的浮盈合计（k-atana#3782）：unrealized 为 null 是有仓位没价，不是 0；price_ts 是合计里最旧那个价的时间。
const pnlRows = z
  .array(z.object({ currency: name, unrealized: optionalNum, price_ts: ms.nullable().optional() }))
  .max(100)
  .transform((rows) =>
    rows.map((row) => ({ currency: row.currency, unrealized: row.unrealized, priceTs: row.price_ts ?? null })),
  )
  .optional()

/** 引擎的 `{字段: {value, confirmable_at, expires_at}}`（时间是 ISO 8601）换成数组；读不出的时间是 null。 */
function pendingCaps(
  pending: Record<string, { value: string | null; confirmable_at: string; expires_at: string }> | undefined,
) {
  const at = (text: string) => (Number.isFinite(Date.parse(text)) ? Date.parse(text) : null)
  const rows = ENGINE_LIMIT_FIELDS.flatMap((field) => {
    const item = pending?.[ENGINE_LIMIT_WIRE[field]]
    if (!item) return []
    const money = (ENGINE_CAP_FIELDS as readonly string[]).includes(field)
    const value = item.value !== null && money ? plainDecimal(item.value) : item.value
    return [{ field, value, confirmableAt: at(item.confirmable_at), expiresAt: at(item.expires_at) }]
  })
  return rows.length > 0 ? { limitsPending: rows } : {}
}

// 先校验再展开指数，避免溢出或下溢的指数让 plainDecimal 补出巨量的零。
const bookedQuantity = z
  .string()
  .max(64)
  .regex(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/)
  .transform((text) => (/^0+(?:\.0+)?[eE]/.test(text) ? '0' : text))
  .refine((text) => {
    const value = Number(text)
    return Number.isFinite(value) && (value !== 0 || !/[eE]/.test(text))
  })
  .transform(plainDecimal)
const bookedRows = z
  .array(z.object({ instrument_id: name, side: z.enum(['LONG', 'SHORT']), quantity: bookedQuantity }))
  .max(100)
const closePositions = z.union([bookedRows, z.unknown().transform(() => null)]).optional()
const booked = (rows: z.output<typeof bookedRows>) =>
  rows.map((p) => ({ instrumentId: p.instrument_id, side: p.side, quantity: p.quantity }))

const instanceSchema = z
  .object({
    id: instanceId,
    catalog_id: name,
    catalog_version: name,
    account: name,
    symbols: z.array(name).max(100),
    params: z.record(z.string().max(128), z.unknown()),
    state: name,
    // 今天（UTC 日）的成交笔数与盈亏（计价币，隔夜仓不计；k-atana snapshot._today）；旧引擎不带是 null。
    fills_today: z.number().int().nonnegative().nullable().default(null),
    pnl_today: optionalNum.default(null),
    // 引擎对这个实例状态的一句说明（k-atana#3772：停止发了、挂单还没撤干净时写原因）；界面原样显示。
    note: prose(2000).nullable().optional(),
    // 本实例自己持仓的浮盈（k-atana#3782）："0" 空仓，null 没价；旧引擎不带。
    unrealized: optionalNum.optional(),
    price_ts: ms.nullable().optional(),
    // 实例自己的回撤线和眼下的盈亏：null 是没设线，pnl 为 null 是引擎算不出（reason 写为什么）；旧引擎不带这个键。
    drawdown: z
      .object({
        stop: optionalNum,
        currency: name.nullable(),
        peak_pnl: optionalNum,
        pnl: optionalNum,
        tripped: z.boolean(),
        reason: prose(ENGINE_PROSE_MAX).nullable(),
      })
      .transform((d) => ({
        stop: d.stop,
        currency: d.currency,
        peakPnl: d.peak_pnl,
        pnl: d.pnl,
        tripped: d.tripped,
        reason: d.reason,
      }))
      .nullable()
      .optional(),
    // 待设置缺什么、实例自己的上限、等确认的放宽；旧引擎不带。
    setup_missing: z
      .array(
        z.object({
          code: name,
          message: prose(2000),
          param: name.nullable(),
          shortfall: name.nullable(),
          currency: name.optional(),
        }),
      )
      .max(20)
      .optional()
      .catch(undefined),
    own_limits: z
      .object({
        max_notional: optionalNum.optional(),
        max_position_notional: optionalNum.optional(),
        drawdown_stop: optionalNum.optional(),
        ...wireExitShape,
      })
      .optional(),
    // 出场的实时状态（k-atana#4071）：连亏笔数、策略支不支持分批止盈、有自己仓位的品种的超时时刻与走到第几档。
    // 旧引擎和没装进节点的实例不带。
    consecutive_losses: z.number().int().nonnegative().optional().catch(undefined),
    take_profit_supported: z.boolean().optional().catch(undefined),
    holdings: z
      .array(
        z
          .object({
            instrument_id: name,
            max_hold_until: ms.nullable(),
            take_profit_done: z.number().int().nonnegative(),
          })
          .transform((h) => ({
            instrumentId: h.instrument_id,
            maxHoldUntil: h.max_hold_until,
            takeProfitDone: h.take_profit_done,
          })),
      )
      .max(100)
      .optional()
      .catch(undefined),
    // 有仓却没挂场上保护止损的品种和原因（原样显示）。自带止损的计划策略、引擎不给挂兜底止损的策略不列，
    // 自有账确认不归本策略的仓也不列：空数组不等于账户里每个仓都有止损。旧引擎不带。
    no_stop: z
      .array(
        z
          // by_design：策略本来就不设止损、也没有单子失败。缺了或读不懂当作 false。
          .object({ instrument_id: name, reason: z.string(), by_design: z.boolean().optional().catch(undefined) })
          .transform((n) => ({ instrumentId: n.instrument_id, reason: n.reason, byDesign: n.by_design === true })),
      )
      .optional()
      .catch(undefined),
    limits_pending: z
      .record(name, z.object({ value: exitValue.unwrap(), confirmable_at: name, expires_at: name }))
      .optional()
      .catch(undefined),
    // 旧引擎不带；任一行损坏就标记整张清单不可用，不拿半张清单给人确认。
    own_positions: closePositions,
    // 上次「平仓并停止」没平完（k-atana#4120），引擎重启后仍是 true；不会自己重试。老引擎不带。
    close_unfinished: z.boolean().optional().catch(undefined),
    // 有仓但归属没确认、引擎不会自动平的。读不懂是 null：这时连 own_positions 也不认，免得把「有仓没认清」当成没有。
    unconfirmed_positions: closePositions,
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
    ...(i.setup_missing?.length ? { setupMissing: i.setup_missing } : {}),
    ...(i.own_limits ? { ownLimits: capsOf(i.own_limits) } : {}),
    ...pendingCaps(i.limits_pending),
    ...(i.consecutive_losses !== undefined ? { consecutiveLosses: i.consecutive_losses } : {}),
    ...(i.take_profit_supported !== undefined ? { takeProfitSupported: i.take_profit_supported } : {}),
    ...(i.holdings ? { holdings: i.holdings } : {}),
    ...(i.no_stop ? { noStop: i.no_stop } : {}),
    ...(i.close_unfinished ? { closeUnfinished: true } : {}),
    ...(i.unrealized !== undefined ? { unrealized: i.unrealized, priceTs: i.price_ts ?? null } : {}),
    ...(i.note ? { note: i.note } : {}),
    ...(i.drawdown !== undefined ? { drawdown: i.drawdown } : {}),
    id: i.id,
    catalogId: i.catalog_id,
    catalogVersion: i.catalog_version,
    account: i.account,
    symbols: i.symbols,
    params: i.params,
    ...knownState(i.state),
    fillsToday: i.fills_today,
    pnlToday: i.pnl_today,
    ...(i.unclaimed ? { unclaimed: i.unclaimed } : {}),
    ...(i.own_positions && i.unconfirmed_positions !== null ? { ownPositions: booked(i.own_positions) } : {}),
    ...(i.own_positions === null || i.unconfirmed_positions === null ? { invalidClosePositions: true } : {}),
    ...(i.unconfirmed_positions?.length ? { unconfirmedPositions: booked(i.unconfirmed_positions) } : {}),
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
// version_date（k-atana#3775）：版本是代码指纹时，指纹覆盖的文件最后一次提交的日期；老引擎不带，有未提交改动是 null。
const versionDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional()
  .catch(undefined)
// 状态 research / paper / live / retired 是引擎一侧的词，这里不收窄成枚举：多一档也照原样显示。
const catalogEntrySchema = z
  .object({
    id: name,
    name: z.string().max(200),
    version: name,
    version_date: versionDate,
    status: name,
    markets: z.array(name).max(20),
    summary: prose(2000),
    sources: z.array(prose(500)).max(50),
    params: z.record(z.string().max(128), z.unknown()),
    // 参数 schema（JSON Schema 的子集，engine-params.ts）：界面按它生成表单，服务按它校验 setParams。不在子集里的只丢这一条。
    params_schema: paramsSchemaField,
    path: z.string().max(500),
  })
  .transform((c) => ({
    id: c.id,
    name: c.name,
    version: c.version,
    ...(c.version_date ? { versionDate: c.version_date } : {}),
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
    instance: name.nullish(),
    reason: prose(ENGINE_PROSE_MAX),
    outcome: name.optional(),
  })
  .transform((i) => {
    const at = typeof i.recorded_at === 'number' ? i.recorded_at : Date.parse(i.recorded_at)
    return {
      recordedAt: Number.isFinite(at) ? at : null,
      action: i.action,
      source: i.source,
      ...(i.instance ? { instance: i.instance } : {}),
      reason: i.reason,
      outcome: i.outcome ?? 'succeeded',
    }
  })

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 跟引擎自己的原因（中文）写在同一列里，不随界面语言变
export const UNREADABLE_GATE = '引擎报的回撤闸读不懂'

/**
 * `drawdown_gate.missing` 里的一条是哪一种原因（k-atana node.drawdown_status、drawdown_gate.parse_config 的原话开头）；
 * 认不出是 null。
 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 对的是引擎原话，不是界面文案 */
export function gateReasonKind(reason: string): 'mode' | 'equity' | 'workspace' | 'unset' | 'broken' | null {
  if (reason.startsWith('执行模式')) return 'mode'
  if (reason.startsWith('没拿到账户总权益')) return 'equity'
  if (reason.startsWith('找不到工作区')) return 'workspace'
  if (reason.startsWith('katana.toml 没配')) return 'unset'
  return reason.includes('katana.toml') ? 'broken' : null
}
/* oxlint-enable katana-i18n/no-cjk-literal */

const lockSchema = z.object({
  lock: lockKind,
  id: name.nullable(),
  why: prose(ENGINE_PROSE_MAX),
  effect: prose(ENGINE_PROSE_MAX),
  since: z.number().int().nullable(),
  token: z.string().max(128),
  releasable: z.boolean(),
})
/** 读不懂的锁也留着，当成解不开的锁：少报一把锁会让人以为能加仓。 */
const lockRow = z.unknown().transform((row): z.output<typeof lockSchema> => {
  const parsed = lockSchema.safeParse(row)
  if (parsed.success) return parsed.data
  const raw = (typeof row === 'object' && row !== null ? row : {}) as Record<string, unknown>
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')
  return {
    lock: text(raw.lock, 128) || 'unknown',
    id: text(raw.id, 128) || null,
    why: text(raw.why, ENGINE_PROSE_MAX),
    effect: text(raw.effect, ENGINE_PROSE_MAX),
    since: null,
    token: '',
    releasable: false,
  }
})

/** 引擎最近的提醒（k-atana#3881）：成交、止损、策略被停、引擎被重新拉起……title、body 是引擎的原话。 */
const noticeSchema = z.object({
  id: z.string().min(1).max(64),
  at: z.number().int(),
  kind: name,
  severity: z.string().max(16),
  title: prose(500),
  body: z.string().max(4000),
})

/** 账户回撤停止单才有的百分数字符串，引擎读不到是 null。 */
const percent = z.string().max(64).nullable().catch(null)
/** 挡着开仓的例外单（k-atana#4117，快照 engine.exceptions），一张一行。 */
const exceptionSchema = z.object({
  id: name,
  kind: name,
  market: name,
  /** 开单的实例；账户级、引擎级的单子是 null。 */
  strategy_id: name.nullable().catch(null),
  /** 账户回撤停止单是闸上的账户名（如 crypto_okx-live、daily）；别的是节点的账户号，还不知道是 null。 */
  account: name.nullable().catch(null),
  why: prose(ENGINE_PROSE_MAX),
  since: z.number().int().nullable(),
  /** confirm 人点一下；venue 先去交易所处理；auto 引擎自己关；none 面板不处理。不认识的当 none。 */
  action: z.enum(['confirm', 'venue', 'auto', 'none']).catch('none'),
  todo: prose(ENGINE_PROSE_MAX),
  releases: prose(ENGINE_PROSE_MAX),
  /** 还差什么；null = 能点。 */
  missing: prose(ENGINE_PROSE_MAX).nullable(),
  releasable: z.boolean(),
  token: z.string().max(128),
  drawdown_pct: percent,
  stop_pct: percent,
  next_stop_pct: percent,
})
/** 读不懂的单子同锁一样留着，当成处理不了的：少报一张会让人以为能加仓。 */
const exceptionRow = z.unknown().transform((row): z.output<typeof exceptionSchema> => {
  const parsed = exceptionSchema.safeParse(row)
  if (parsed.success) return parsed.data
  const raw = (typeof row === 'object' && row !== null ? row : {}) as Record<string, unknown>
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')
  return {
    id: text(raw.id, 128),
    kind: text(raw.kind, 128) || 'unknown',
    market: text(raw.market, 128),
    strategy_id: text(raw.strategy_id, 128) || null,
    account: text(raw.account, 128) || null,
    why: text(raw.why, ENGINE_PROSE_MAX),
    since: null,
    action: 'none',
    todo: '',
    releases: '',
    missing: null,
    releasable: false,
    token: '',
    drawdown_pct: null,
    stop_pct: null,
    next_stop_pct: null,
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
        halted: prose(ENGINE_PROSE_MAX).nullable().optional(),
        // 眼下锁着的锁（k-atana#3831）；老引擎不带。why、effect 是引擎的原话。
        locks: z.array(lockRow).max(500).optional(),
        exceptions: z.array(exceptionRow).max(1000).optional(),
        ts: ms.nullable(),
        // 最近的提醒，服务照着推手机；老引擎不带。读不懂的那条丢掉，不连累整帧。
        notices: goodRows(noticeSchema, 100).optional(),
        // 执行端动的是不是真钱；现在的引擎不带，界面按真钱处理。
        real_money: z.boolean().optional(),
        // 回撤闸（k-atana#3763）：两条线是账户回撤的百分数；missing 非空就是没有闸。老引擎不带。
        drawdown_gate: z
          .object({
            warn_pct: num.nullable(),
            stop_pct: num.nullable(),
            missing: z.array(prose(2000)).max(50),
            // 当前状态 ok / warn / stopped / unknown；不认识的词当 unknown，别让整帧被丢掉。
            status: z.enum(['ok', 'warn', 'stopped', 'unknown']).catch('unknown').optional(),
            drawdown_pct: num.nullable().optional(),
            peak_equity: num.nullable().optional(),
            equity: num.nullable().optional(),
            currency: name.nullable().optional(),
            /** 判定时间，UTC 毫秒。 */
            at: ms.nullable().optional(),
            /** 线配了没有（k-atana#4097）：true 而 missing 非空是开着但判不出。老引擎不带，也就改不了。 */
            enabled: z.boolean().optional(),
            /** 眼下这两条线从什么时候起用，UTC 毫秒。 */
            since: ms.nullable().optional(),
          })
          .nullable()
          .optional()
          // 读不懂的闸当成没有闸在起作用，不当成正常。
          .catch(() => ({ warn_pct: null, stop_pct: null, missing: [UNREADABLE_GATE], status: 'unknown' as const })),
      })
      .passthrough(),
    account: z.object({
      account_id: name.nullable(),
      balances: z.array(z.object({ currency: name, total: num, free: num, locked: num })).max(100),
      pnl: pnlRows,
      unattributed: pnlRows,
    }),
    strategies: z.array(strategySchema).max(100),
    // 参数表读不懂的策略不收：改参数时查不到它，服务就拒，不会放过没校验的参数。
    catalog: goodRows(catalogEntrySchema, 500).default([]),
    instances: z.array(instanceSchema).max(200),
    instruments: z.array(instrumentSpecSchema).max(500).default([]),
    orders: z.array(orderSchema).max(5000),
    fills: z.array(fillSchema).max(5000),
    fills_total: z.number().int().nonnegative().optional(),
    fills_truncated: z.boolean().optional(),
    positions: z.array(positionSchema).max(1000),
    interventions: goodRows(interventionSchema, 1000).optional(),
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
      ...(s.engine.locks ? { locks: s.engine.locks } : {}),
      ...(s.engine.notices ? { notices: s.engine.notices } : {}),
      ...(s.engine.exceptions ? { exceptions: s.engine.exceptions } : {}),
      ts: s.engine.ts,
      ...(s.engine.real_money !== undefined ? { realMoney: s.engine.real_money } : {}),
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
              ...(s.engine.drawdown_gate.enabled === undefined
                ? {}
                : { enabled: s.engine.drawdown_gate.enabled, since: s.engine.drawdown_gate.since ?? null }),
            },
          }
        : {}),
    },
    account: {
      accountId: s.account.account_id,
      balances: s.account.balances,
      ...(s.account.pnl ? { pnl: s.account.pnl } : {}),
      ...(s.account.unattributed ? { unattributed: s.account.unattributed } : {}),
    },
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
/** 界面、历史、监控里写的实例状态：回撤线锁着写「风控暂停」；停了、出错的照实写，不被锁盖住。 */
export const shownInstanceState = (row: Pick<EngineInstance, 'state' | 'drawdown'>): EngineInstance['state'] =>
  row.drawdown?.tripped && row.state !== 'error' && row.state !== 'stopped' ? 'risk_paused' : row.state
export type EngineLock = NonNullable<EngineSnapshot['engine']['locks']>[number]
export type EngineLockRelease = EngineOpInput<'engine.lock.release'>
export type EngineException = NonNullable<EngineSnapshot['engine']['exceptions']>[number]
export type EngineExceptionResolve = EngineOpInput<'engine.exception.resolve'>
export type EngineDrawdownGateInput = EngineOpInput<'engine.drawdownGate.set'>
/** 回撤闸指令的回执：message 是引擎原话；loosens 是这次放宽了哪几项。 */
export type EngineDrawdownGateResult = {
  ok: boolean
  message?: string
  loosens?: string[]
  /** 交易锁锁着时放宽或关闸被服务拒；unanswered 是发出去了没等到回执，引擎可能已经改了；busy 是前一次还在等回执，这一次没发。 */
  error?: 'trading_locked' | 'unanswered' | 'busy'
}
export type EngineIntervention = NonNullable<EngineSnapshot['interventions']>[number]

/** 桥对指令的回执；实例的指令把 id 原样带回（服务按 cmd 加 id 对回执）。 */
// 回执不查版本：停止是安全路径，v1 的引擎回的 {v:1, cmd:'stop'} 也要收，不然交易锁会误报「引擎未确认停止」。
export const engineAckSchema = z.object({
  v: z.number().int(),
  type: z.literal('ack'),
  cmd: z.enum([
    'stop',
    'instance.pause',
    'instance.stop_entries',
    'instance.resume',
    'instance.stop',
    'instance.close_stop',
    'instance.set_params',
    'instance.create',
    'instance.remove',
    'lock.release',
    'exception.resolve',
    'instance.limits',
    'instance.limits.confirm',
    'instance.limits.cancel',
    'instance.set_plan_levels',
    'instance.adopt_position',
    'instance.leave_position',
    'account.set_drawdown_gate',
  ]),
  id: name.nullish(),
  /** instance.create 成功时：新实例在节点里的编号（如 Trend-td_btc）；id 是请求里的实例名。 */
  instance: name.optional(),
  ok: z.boolean(),
  message: prose(ENGINE_PROSE_MAX).optional(),
  /** instance.limits、account.set_drawdown_gate 和 instance.set_plan_levels 这次会放宽或已放宽的字段。 */
  loosens: z.array(name).max(20).optional(),
  /** instance.set_plan_levels 没成时改到哪一步（refused / partial / unsaved / unconfirmed）；认不得的值照带，读不懂当没带。 */
  outcome: name.optional().catch(undefined),
})

/** 桥对 market.volumes 的回答（k-atana attach.volumes_reply）；顺序就是引擎排的名次。 */
export const engineVolumesFrameSchema = z.object({
  ok: z.boolean(),
  message: z.string().max(2000).optional(),
  instruments: z
    .array(
      z
        .object({ instrument: name, quote_volume_24h: z.string().min(1).max(64) })
        .transform((r) => ({ instrumentId: r.instrument, quoteVolume24h: r.quote_volume_24h })),
    )
    .max(20_000)
    .optional(),
})
export type EngineVolumeRow = { instrumentId: string; quoteVolume24h: string }
export type EngineVolumesResult =
  | { ok: true; instruments: EngineVolumeRow[] }
  | { ok: false; message: string; kind?: 'too_old' }

// 启动预估的回答（k-atana preview.py）：金额是十进制字符串；ok=false 只带原因。引擎算的数原样给界面。
export const enginePreviewFrameSchema = z
  .object({
    v: z.literal(ENGINE_BRIDGE_VERSION),
    type: z.literal('preview'),
    id: name.nullable().optional(),
    ok: z.boolean(),
    message: prose(2000).optional(),
    reason: prose(2000).optional(),
    currency: name.optional(),
    equity: optionalNum.optional(),
    price: num.optional(),
    estimate: z
      .object({
        quantity: num,
        notional: num,
        equity_pct: optionalNum,
        margin_upper_bound: num,
        has_stop: z.boolean(),
        stop_price: optionalNum,
        stop_distance: optionalNum,
        max_loss: optionalNum,
        exceeds_max_notional: z.boolean(),
        no_order_reason: prose(2000).nullable(),
      })
      .nullable()
      .optional(),
    suggested: z
      .object({
        max_notional: num,
        max_position_notional: num,
        max_position_quantity: num,
        drawdown_stop: num,
        min_equity: optionalNum,
      })
      .nullable()
      .optional(),
  })
  .transform((frame) => ({
    id: frame.id ?? null,
    ok: frame.ok,
    message: frame.message,
    preview: {
      reason: frame.reason ?? null,
      currency: frame.currency ?? null,
      equity: frame.equity ?? null,
      price: frame.price ?? null,
      estimate: frame.estimate
        ? {
            quantity: frame.estimate.quantity,
            notional: frame.estimate.notional,
            equityPct: frame.estimate.equity_pct,
            marginUpperBound: frame.estimate.margin_upper_bound,
            hasStop: frame.estimate.has_stop,
            stopPrice: frame.estimate.stop_price,
            stopDistance: frame.estimate.stop_distance,
            maxLoss: frame.estimate.max_loss,
            exceedsMaxNotional: frame.estimate.exceeds_max_notional,
            noOrderReason: frame.estimate.no_order_reason,
          }
        : null,
      suggested: frame.suggested
        ? {
            maxNotional: frame.suggested.max_notional,
            maxPositionNotional: frame.suggested.max_position_notional,
            maxPositionQuantity: frame.suggested.max_position_quantity,
            drawdownStop: frame.suggested.drawdown_stop,
            minEquity: frame.suggested.min_equity,
          }
        : null,
    },
  }))
export type EnginePreview = z.output<typeof enginePreviewFrameSchema>['preview']
/**
 * 失败时 kind 说能不能照样启动：too_old 引擎不认识 preview（也就没有限额，不能启动）；no_estimate 引擎有限额、
 * 只是这个策略没有预估（可以启动）；不带的是超时、断线、算不出，都不能启动。
 */
export type EnginePreviewResult =
  | { ok: true; preview: EnginePreview }
  | { ok: false; message: string; kind?: 'too_old' | 'no_estimate' }
/** 预估的结果够不够启动：没有答复、答复是失败都不够。 */
export const previewAllowsStart = (result: EnginePreviewResult | null): boolean =>
  result !== null && (result.ok || result.kind === 'no_estimate')
/** 改实例上限的回执：message 是引擎的话（待生效、被拒的原因）。现值从快照看，回执不当现值用。 */
export type EngineLimitsResult =
  | { ok: true; message?: string }
  | { ok: false; message: string; loosens?: EngineLimitField[] }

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
          version_date: versionDate,
          status: name,
          markets: z.array(name).max(20),
          summary: prose(2000),
          params_schema: z.unknown(),
          instrument_param: name.nullable(),
          attachable: z.boolean(),
          reason: prose(2000).optional(),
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
    strategies: frame.strategies.map((item) => {
      // 参数表读不懂的策略留在清单里但不能启动，写明原因；别的策略照常。
      const schema = parseParamsSchema(item.params_schema)
      return {
        id: item.id,
        name: item.name,
        version: item.version,
        ...(item.version_date ? { versionDate: item.version_date } : {}),
        status: item.status,
        markets: item.markets,
        summary: item.summary,
        paramsSchema: schema.ok ? schema.schema : ({ type: 'object', properties: {} } as ParamsSchema),
        instrumentParam: item.instrument_param,
        attachable: item.attachable && schema.ok,
        reason: schema.ok
          ? (item.reason ?? null)
          : `unsupported parameter schema: ${schema.errors.join('; ').slice(0, 300)}`,
      }
    }),
    venues: frame.venues,
  }))
export type EngineAttachCatalog = z.output<typeof engineCatalogFrameSchema>
export type EngineAttachable = EngineAttachCatalog['strategies'][number]

export type EngineCatalogResult = { ok: true; catalog: EngineAttachCatalog } | { ok: false; message: string }
/**
 * 挂策略的结果：成功带新实例的编号；服务自己拦下的带 invalid（没转发给引擎）。
 * limits_unsupported：引擎太旧、不认限额，没有启动。limits_not_applied：实例挂上了，但引擎报的限额跟要的不一样；
 * unanswered：指令发出去了、没等到回执，引擎可能已经挂上，要人去核对。
 * limits_unsaved：要求的限额存不下，没有启动。
 * paused 说服务替人暂停成功没有，applied 是引擎实际报的（一直没报是 null）。
 */
export type EngineCreateResult =
  | { ok: true; id: string }
  | {
      ok: false
      message: string
      error?: 'invalid' | 'limits_unsupported' | 'unanswered' | 'limits_unsaved'
      fields?: Record<string, string>
      /** limits_unsupported：引擎不认识的出场设置；没带是限额本身不认识。 */
      missing?: EngineExitField[]
    }
  | {
      ok: false
      message: string
      error: 'limits_not_applied'
      id: string
      paused: boolean
      applied: EngineOwnLimits | null
      /** 要了、引擎没照记下的出场设置。 */
      missing?: EngineExitField[]
    }

/**
 * tv_signal 的 model_key_env 只能是空，或给 AI 用的专用变量名（k-atana 同一条规则）：引擎会把这个变量的值发给模型接口，
 * 填了别的名字（比如交易所密钥的）就把那把密钥送出去了。所以服务在挂、预估、改参数时都先查，不过不发给引擎。
 */
export const AI_KEY_ENV_NAME = /^(AI_MODEL_KEY(_[A-Z0-9_]{1,32})?)?$/
/** 服务拒绝时的说明；不带填进来的值。 */
export const AI_KEY_ENV_REFUSED = 'must be empty, AI_MODEL_KEY, or AI_MODEL_KEY_ followed by 1-32 of A-Z, 0-9 and _'
export const aiKeyEnvRefused = (params: Record<string, unknown>): boolean => {
  if (!Object.hasOwn(params, 'model_key_env')) return false
  const name = params.model_key_env
  return typeof name !== 'string' || !AI_KEY_ENV_NAME.test(name)
}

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
  if (aiKeyEnvRefused(params)) errors.model_key_env = AI_KEY_ENV_REFUSED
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
  /** 服务记着、引擎帧里没有的每实例几项（回测凭据、启动时要求的限额眼下没到位的）；按实例 id。 */
  records: Record<string, EngineInstanceRecord>
  /**
   * 交易锁锁上时服务叫引擎整台停止的结果（ADR 0042 第 4 条；发停止的只有服务，0029）。没有（从没锁过、本机服务没配引擎）时不带；
   * 下一次锁上时先清掉再重发。
   */
  lockStop?: EngineLockStop
  /** 被网关拒了的引擎单，最近的在前，最多 50 条（#1490）；从没拒过不带。 */
  orderRejects?: EngineOrderRejectRecord[]
  /** 每个账户的额度和回撤线是下单前拦（账户的下单经网关）还是事后守（专用账户模式）；按引擎说的账户名（#1490）。 */
  accountGuards?: Record<string, EngineGuardMode>
  /** 收到最近一帧的时刻（服务的墙钟）。 */
  receivedAt: number | null
}

/** ok 是引擎说收到了停止请求，不是停好了；失败时 message 是原因，锁牌子据此写「引擎未确认停止」。真停没停看 stoppedAt。 */
export type EngineLockStop = {
  at: number
  ok: boolean
  message?: string
  /** 哪一次急停发的（risk.estop 的 id）；只是锁交易发的不带。 */
  estopId?: string
  /** 停止请求有结果之后的快照里，引擎停了、没有实例还在交易的时刻；还没看到是 null。 */
  stoppedAt: number | null
  /** 最近一帧里还在交易的实例。 */
  running: string[]
}

/** 原生 OKX 编码和工作台的规范编码不能混读。BTCUSDT-PERP.OKX 已经是品种引用。 */
export function nativeOkxSymbol(id: string) {
  const match = /^([^-]+)-([^-]+)(-SWAP)?\.OKX$/.exec(id)
  if (!match || match[2] === 'PERP') return null
  return { base: match[1], quote: match[2], perp: !!match[3] }
}

/** 执行端决定数量口径。账户闸门只说明何时检查风险，同名账户可能属于别的执行端。 */
export function engineQuantityUnit({ exec }: EngineSnapshot['engine']) {
  if (exec === 'gateway') return 'base'
  if (exec === 'sandbox' || exec === 'replay' || exec === 'okx-demo' || exec === 'okx-live') return 'native'
  return 'unknown'
}

/** 可能还会开仓的实例：急停和交易锁要停的就是它们，也不当成已停。状态不认识的（引擎比这边新）按还在跑算。 */
export const engineTrading = (instance: Pick<EngineInstance, 'state'>): boolean =>
  instance.state === 'running' || instance.state === 'entries_stopped' || instance.state === 'unknown'

/** message：引擎在成功回执里带的话，只有处理例外单带上来。unanswered：指令可能已经到了引擎、没等到回执（「平仓并停止」要据此别说成「什么都没改」）。 */
export type EngineStopResult = { ok: true; message?: string } | { ok: false; message: string; unanswered?: boolean }
/** 启动时要求的一项限额没到位：required 是要求的，actual 是眼下的（null 是没有）。 */
export type EngineLimitGap = { field: EngineLimitField; required: string; actual: string | null }
/** unknown：服务眼下不知道这个实例的记录（引擎还没报账户 / 存档读不出来），不是「没有」。 */
export type EngineInstanceRecord = {
  /** 服务识别的启动批次。同名重建即更换，即使两次使用同一份回测凭据。 */
  birth?: string
  launch?: LaunchRecord | null
  limitsMissing?: EngineLimitGap[]
  unknown?: 'account' | 'archive'
}
/** 实例指令的结果：交易锁锁着时恢复由服务拒（trading_locked，#1494），启动时要求的限额没到位也拒（limits_missing，missing 是哪几项），存档读不出来、不知道要求过什么也拒（limits_unreadable），都不转发给引擎。 */
export type EngineInstanceResult =
  | EngineStopResult
  | { ok: false; error: 'trading_locked' | 'limits_unreadable'; message: string }
  | { ok: false; error: 'limits_missing'; message: string; missing: EngineLimitGap[] }

/** setParams 的结果：引擎的回执，或服务自己拦下的（没有转发）。 */
export type EngineSetParamsResult =
  | EngineStopResult
  | { ok: false; error: 'not_paused' | 'invalid_params' | 'old_code'; message: string }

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
      error: snapshot?.catalog.some((item) => item.id === instance.catalogId) ? 'old_code' : 'invalid_params',
      message: `no catalog entry ${instance.catalogId}@${instance.catalogVersion} to validate against`,
    }
  if (aiKeyEnvRefused(params))
    return { ok: false, error: 'invalid_params', message: `model_key_env: ${AI_KEY_ENV_REFUSED}` }
  const checked = checkParams(entry.paramsSchema, params)
  return checked.ok ? null : { ok: false, error: 'invalid_params', message: checked.errors.join('; ') }
}

/** 引擎这一族 op 在服务一侧的处理（ChannelServer 调它；实现在 packages/service/src/engines/）。 */
export type EngineHost = {
  /** 启动前回测；返回取消函数。服务没有「策略引擎」进程管理时没有这一项。 */
  backtest?(input: EngineBacktestInput, done: (outcome: EngineBacktestOutcome) => void): () => void
  /** 读回测记录：列表是 `{ runs }`，单次是结果包；grid 是参数扫描。返回取消函数；同样只在有进程管理时有。 */
  backtestRead?(run: string | undefined, done: (outcome: EngineBacktestOutcome) => void, grid?: boolean): () => void
  /** 运行记录；没有数据目录的服务不记，没有这个方法。 */
  history?(from: number, to: number): Promise<EngineHistory>
  watch(push: (view: EngineView) => void): () => void
  /** reason：人填的停止原因（已去空白，空的是 undefined）。 */
  stop(reason?: string): Promise<EngineStopResult>
  /** 实例的暂停、只停开仓、恢复、停止（reason 同上）；交易锁锁着时恢复回 trading_locked，不发给引擎。 */
  instance(command: EngineInstanceCommand, id: string, reason?: string): Promise<EngineInstanceResult>
  /** 解锁（带人看到的 token）；交易锁锁着时服务拒（trading_locked），不发给引擎。 */
  release(input: EngineLockRelease): Promise<EngineInstanceResult>
  /** 处理一张例外单（k-atana#4117）：引擎复查过了才关。 */
  resolve(input: EngineExceptionResolve): Promise<EngineInstanceResult>
  /** 改账户回撤闸：原样转给引擎，回执带引擎的话。 */
  setDrawdownGate(input: EngineDrawdownGateInput): Promise<EngineDrawdownGateResult>
  /** 回答认不出来源的仓：positions 是用户看到的那一份，原样转给引擎。 */
  claim(
    command: EngineClaimCommand,
    id: string,
    positions: readonly EngineClaimPosition[],
  ): Promise<EngineInstanceResult>
  /** 改参数：服务先检查（checkSetParams），不过不转发。 */
  setParams(id: string, params: Record<string, unknown>): Promise<EngineSetParamsResult>
  /** 挂策略的表单数据（问引擎的 catalog）。 */
  catalog(): Promise<EngineCatalogResult>
  /** 挂策略：服务先检查（checkCreate），过了转给引擎；成功且带了额度就存下额度。 */
  create(input: EngineCreateInput): Promise<EngineCreateResult>
  /** 启动前预估：原样问引擎，不挂实例。 */
  preview(input: EnginePreviewInput): Promise<EnginePreviewResult>
  /** 改计划持仓的止损、止盈价；交易锁锁着时不带 confirmed 转发，引擎判出放宽就回 trading_locked。 */
  setPlanLevels(id: string, input: EnginePlanLevelsInput): Promise<EnginePlanLevelsResult>
  volumes(): Promise<EngineVolumesResult>
  /** 改实例自己的单笔与持仓名义上限、确认或取消待生效的放宽；规则全在引擎。 */
  setLimits(id: string, input: EngineLimitsInput): Promise<EngineLimitsResult>
  confirmLimits(id: string, fields: EngineLimitField[], expected: EngineLimitValues): Promise<EngineLimitsResult>
  cancelLimits(id: string, fields?: EngineLimitField[]): Promise<EngineLimitsResult>
  /** 桥收到引擎的下单意图时交给谁（入口接线时装上，#1490）；没装就回拒。 */
  attachOrders?(gateway: EngineOrderGateway): void
  /**
   * 全局交易锁锁上了（交易模块调）：对每个还在交易的实例发 instance.pause，原因写「交易锁」，再发整台 stop（#708 的行为照旧）。
   * 停没停下写进 lockStop；estopId 是急停的编号，原样带进去。解锁不恢复。发不出去的不抛错（引擎不在时界面那边的「引擎未确认停止」牌子照旧说明）。
   */
  tradeLocked(estopId?: string): Promise<void>
}

/** 桥还活着吗：连着，而且最近 ENGINE_STALE_MS 内收到过一帧。 */
export const engineFresh = (view: EngineView, now: number): boolean =>
  view.link === 'connected' && view.receivedAt !== null && now - view.receivedAt <= ENGINE_STALE_MS

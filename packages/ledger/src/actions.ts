// SPDX-License-Identifier: AGPL-3.0-only
import { dedupeIndexKey, type LedgerData } from './data.ts'
import { isMultiple, normalize, parseDec } from './num.ts'
import {
  ACCOUNT_SOURCES,
  INSTRUMENT_KINDS,
  INTENT_BYS,
  INTENT_VERDICTS,
  MARGIN_MODES,
  RECONCILE_DIFF_KINDS,
  RECONCILE_LAYERS,
  RECONCILE_STATUSES,
  SNAPSHOT_REASONS,
  SNAPSHOT_SOURCES,
  TERMINAL_ORDER_STATES,
  TAG_GROUPS,
  type Account,
  type AccountSnapshot,
  type AccountSource,
  type Arrival,
  type Batch,
  type CashflowKind,
  type Cashflow,
  type Changes,
  type CostMethod,
  type Fee,
  type FeeKind,
  type FileMeta,
  type InstrumentKind,
  type InstrumentSpec,
  type Intent,
  type IntentBy,
  type IntentPlan,
  type IntentRequest,
  type IntentVerdict,
  type Order,
  type OrderState,
  type OrderType,
  type Origin,
  type PositionMode,
  type Playbook,
  type PositionSide,
  type MarginMode,
  type MarginSetting,
  type ReconcileDiff,
  type ReconcileLayer,
  type ReconcileRun,
  type ReconcileStatus,
  type ReplayMeta,
  type Side,
  type SnapshotReason,
  type SnapshotSource,
  type StrategyVersion,
  type Tag,
  type TagGroup,
  type Trade,
  type TripReview,
} from './types.ts'

// 台账的任何修改都是一个 LedgerAction，经 controller.ledgerAction 进来（决策记录 0014，照 0010 的做法）：界面、Agent、导入器、适配器
// 用同一个入口，校验只写在这里。applyLedgerAction 是纯函数：吃当前快照和动作，吐出要落的记录和结果，不碰存储、不改快照。
// 来源与发起者的对应、Agent 只能补录（进待确认批次）、live / sim / replay 的成交只读，都在这里拦。

export const MAX_ROWS = 100_000
const MAX_ACCOUNTS = 100
const MAX_NAME = 64
/** 标签（错误类型）名字的字数上限（界面的输入框用同一个数）。 */
export const MAX_TAG_NAME = MAX_NAME
const MAX_NOTE = 500
const MAX_PLAYBOOKS = 200
const MAX_TAGS = 200
/** 复盘笔记比成交备注（500 字）长：一笔交易的总结、剧本、当时怎么想的，写得下一段话。 */
export const MAX_REVIEW_NOTE = 4000
const MAX_REVIEW_TAGS = 20
/** 一笔交易的 id 是 `账户|品种|腿|成交`（trips.ts），比一般的 id 长。 */
const MAX_TRIP_ID = 512
const MAX_ID = 64
/** 一个账户最多记多少个品种的保证金设置；杠杆倍数的台账层上限（具体品种能开多少倍由场所规则管，Gateway 校验）。 */
const MAX_MARGIN_SETTINGS = 200
const MAX_LEVERAGE = 1000
/** 允许的时钟误差：成交时间比现在晚超过这么久算在未来。 */
const FUTURE_SKEW = 5 * 60_000

export type TradeInput = {
  instrument: string
  side: Side
  qty: string
  price: string
  /** UTC 毫秒。 */
  time: number
  kind?: 'fill' | 'opening'
  execId?: string | null
  orderId?: string | null
  fees?: Fee[]
  liquidity?: 'maker' | 'taker' | null
  positionSide?: PositionSide | null
  effectHint?: 'open' | 'close' | null
  note?: string
  playbookId?: string | null
}

export type OrderInput = {
  instrument: string
  side: Side
  type: OrderType
  tif?: string | null
  qty: string
  price?: string | null
  stopPrice?: string | null
  state: OrderState
  filledQty?: string
  avgPrice?: string | null
  createdAt: number
  endedAt?: number | null
  exchangeOrderId?: string | null
  comment?: string
  /** 谁决定的、指向哪条意图、发给交易所的客户端委托号（#429）；没有就不写，读成「不可知」。 */
  by?: IntentBy | null
  intentId?: string | null
  clientId?: string | null
}

/** 委托的改动（只由适配器写：挂单的状态是场所的状态）。已结束的委托不能再改。 */
export type OrderPatch = {
  state?: OrderState
  filledQty?: string
  avgPrice?: string | null
  qty?: string
  price?: string | null
  stopPrice?: string | null
  endedAt?: number | null
  comment?: string
  /** 回放场所用它记括号单、保护单的归属（'bracket:<入场单号>'、'oco:<组首单号>'），恢复会话时据此接回。 */
  exchangeOrderId?: string | null
}

export type CashflowInput = {
  time: number
  kind: CashflowKind
  currency: string
  amount: string
  instrument?: string | null
  note?: string
}

export type InstrumentInput = {
  ref: string
  kind: InstrumentKind
  base: string
  quote: string
  tickSize?: string
  contractSize?: string
  qtyStep?: string
  allowShort?: boolean
}

export type IntentInput = {
  instrument: string
  /** 决定的时刻，UTC 毫秒。 */
  time: number
  by: IntentBy
  agent?: string | null
  approvedBy?: string | null
  approvedAt?: number | null
  strategyId?: string | null
  strategyVersionId?: string | null
  verdict: IntentVerdict
  rulesHit?: string[]
  request: IntentRequest
  arrival?: Arrival | null
  plan?: IntentPlan | null
}

/** 意图事后只能补结局和证据：批准、过期、核实后的 verdict，批准人，补记的到达价和计划。谁决定、请求原样、时刻不能改。 */
export type IntentPatch = Partial<
  Pick<Intent, 'verdict' | 'rulesHit' | 'approvedBy' | 'approvedAt' | 'arrival' | 'plan' | 'strategyVersionId'>
>

export type StrategyVersionInput = {
  strategyId: string
  engine: string
  fingerprint: string
  params?: Record<string, string>
  parentId?: string | null
  firstSeenAt: number
}

/** 指纹和 strategyId 是版本的身份，不能改；引擎名和参数的可读键值可以更正。 */
export type StrategyVersionPatch = Partial<Pick<StrategyVersion, 'engine' | 'params'>>

export type AccountSnapshotInput = {
  time: number
  equity: string
  wallet?: string | null
  unrealized?: string | null
  currency: string
  source: SnapshotSource
  reason: SnapshotReason
}

export type AccountSnapshotPatch = Partial<
  Pick<AccountSnapshot, 'equity' | 'wallet' | 'unrealized' | 'currency' | 'source' | 'reason'>
>

export type ReconcileRunInput = {
  from: number
  to: number
  layer: ReconcileLayer
  status: ReconcileStatus
  counts: { ours: number; theirs: number; matched: number }
  diffs?: ReconcileDiff[]
  at: number
  endpoint: string
}

export type ReconcileRunPatch = Partial<Pick<ReconcileRun, 'status' | 'counts' | 'diffs'>>

export type LedgerAction =
  | {
      type: 'account.create'
      name: string
      source?: AccountSource
      currency: string
      positionMode?: PositionMode
      costMethod?: CostMethod
      external?: { provider: string; ref: string } | null
      /** 回放账户的回放交易设置（只由适配器给）。 */
      replay?: ReplayMeta
    }
  | {
      type: 'account.update'
      account: string
      patch: {
        name?: string
        costMethod?: CostMethod
        positionMode?: PositionMode
        archived?: boolean
        /** 重新绑定到另一段回放、推进记到的最后一刻、标结束（只由适配器改）。 */
        external?: { provider: string; ref: string }
        replay?: Partial<Pick<ReplayMeta, 'lastTime' | 'endedAt'>>
        /** 记（或改）一个品种的保证金模式与杠杆（只由适配器改，决策记录 0026）；一次一个品种，整条替换。 */
        margin?: MarginSetting
      }
    }
  | { type: 'account.delete'; account: string; withRecords?: boolean }
  | { type: 'instrument.upsert'; spec: InstrumentInput }
  | { type: 'trade.add'; account: string; trades: TradeInput[] }
  | { type: 'trade.update'; id: string; patch: Partial<Omit<TradeInput, 'instrument'>> }
  | { type: 'trade.annotate'; id: string; note?: string; playbookId?: string | null }
  | { type: 'trade.delete'; ids: string[] }
  /** 剧本（交易日志的分类，#238）：只在界面上建、改、删；删掉时指着它的成交的 playbookId 一并清空。 */
  | { type: 'playbook.create'; name: string; icon?: string; description?: string }
  | { type: 'playbook.update'; id: string; patch: { name?: string; icon?: string; description?: string } }
  | { type: 'playbook.delete'; id: string }
  /**
   * 标签（#390，决策记录 0027）：第一版只有错误类型（group: 'mistake'）。只在界面上建、改、删；
   * 删掉时复盘里指着它的 tagIds 一并清掉。
   */
  | { type: 'tag.create'; name: string; group?: TagGroup; description?: string }
  | { type: 'tag.update'; id: string; patch: { name?: string; description?: string } }
  | { type: 'tag.delete'; id: string }
  /**
   * 给一笔交易写（或改）复盘；id 是 Trip.id（trips.ts），account 是它所属的账户。没写的字段保持原样，没有这份复盘就新建。
   * 只在界面上做；任何来源的账户（含实盘、回放）都能写，复盘是人写的笔记，不是账户里的事实。
   */
  | {
      type: 'review.set'
      id: string
      account: string
      patch: { note?: string; playbookId?: string | null; tagIds?: string[] }
    }
  | { type: 'review.delete'; id: string }
  | { type: 'order.add'; account: string; orders: OrderInput[] }
  /** 挂单的成交进度、改价改量、撤销、过期：只由适配器写（决策记录 0016）。 */
  | { type: 'order.update'; updates: { id: string; patch: OrderPatch }[] }
  | { type: 'order.delete'; ids: string[] }
  | { type: 'cashflow.add'; account: string; cashflows: CashflowInput[] }
  | { type: 'cashflow.delete'; ids: string[] }
  /**
   * 意图、策略版本、账户快照、对账记录（#429）：由适配器写（网关、服务里的定时作业），挂在一个批次上，撤销批次时一起去掉；
   * 手工、导入账户只接受界面与导入来源，规则同成交（writeDenied）。Agent 不写这四类。
   */
  | { type: 'intent.add'; account: string; intents: IntentInput[] }
  | { type: 'intent.update'; updates: { id: string; patch: IntentPatch }[] }
  | { type: 'intent.delete'; ids: string[] }
  | { type: 'strategyVersion.add'; account: string; versions: StrategyVersionInput[] }
  | { type: 'strategyVersion.update'; updates: { id: string; patch: StrategyVersionPatch }[] }
  | { type: 'strategyVersion.delete'; ids: string[] }
  | { type: 'snapshot.add'; account: string; snapshots: AccountSnapshotInput[] }
  | { type: 'snapshot.update'; updates: { id: string; patch: AccountSnapshotPatch }[] }
  | { type: 'snapshot.delete'; ids: string[] }
  | { type: 'reconcile.add'; account: string; runs: ReconcileRunInput[] }
  | { type: 'reconcile.update'; updates: { id: string; patch: ReconcileRunPatch }[] }
  | { type: 'reconcile.delete'; ids: string[] }
  | {
      type: 'import.commit'
      account: string
      /** 解析在动作外做（csv.ts），这里只校验与去重。 */
      rows: TradeInput[]
      file: FileMeta
      /** 导入文件里出现、台账里还没有的品种的规格；已有的不覆盖。 */
      instruments?: InstrumentInput[]
    }
  | { type: 'batch.undo' | 'batch.accept' | 'batch.reject'; batch: string }

/** 形状同 panels/kit 的 ActionResult（台账在面板之下，不引用它）。 */
export type LedgerResult = ({ ok: true; message?: string; id?: string } | { ok: false; message: string }) & {
  /** 新增了多条记录（order.add 等）时，按输入顺序给出新记录的 id；只有一条时 id 也是它。 */
  ids?: string[]
  batchId?: string
  added?: number
  skipped?: number
  conflicts?: number
}

/** agent：origin 是 agent 时，是哪个 Agent 发的（记进批次，给待确认和审计看）。 */
export type ActionContext = {
  origin: Origin
  now: number
  newId: () => string
  agent?: string
  /** 剧本不在这本台账里（服务里的台账只有网关的账户，剧本在前端）：成交的备注上写剧本 id 时不查它存不存在，当作不透明字段存下来。 */
  externalPlaybooks?: boolean
}

const fail = (message: string): { changes: Changes; result: LedgerResult } => ({
  changes: {},
  result: { ok: false, message },
})
const done = (changes: Changes, result: Partial<LedgerResult> = {}): { changes: Changes; result: LedgerResult } => ({
  changes,
  result: { ok: true, ...result } as LedgerResult,
})

/** 一条保证金设置：形状不对返回原因。 */
function marginSettingFrom(value: unknown): MarginSetting | string {
  if (!isRecord(value)) return 'margin 要是对象'
  const instrument = text(value.instrument, MAX_ID)
  if (!instrument) return 'margin.instrument 要有品种'
  if (!MARGIN_MODES.includes(value.mode as MarginMode)) return `margin.mode 是 ${MARGIN_MODES.join(' 或 ')}`
  const leverage = value.leverage
  if (typeof leverage !== 'number' || !Number.isInteger(leverage) || leverage < 1 || leverage > MAX_LEVERAGE)
    return `margin.leverage 是 1 到 ${MAX_LEVERAGE} 的整数`
  return { instrument, mode: value.mode as MarginMode, leverage }
}

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** 回放账户的回放交易设置：形状不对返回原因。 */
function replayMetaFrom(value: unknown): ReplayMeta | string {
  if (!isRecord(value)) return 'replay 要是对象'
  const instrument = text(value.instrument, MAX_ID)
  const rate = typeof value.commissionRate === 'string' ? normalize(value.commissionRate) : null
  const perUnit = typeof value.commissionPerUnit === 'string' ? normalize(value.commissionPerUnit) : null
  const cash = value.cash === null ? null : typeof value.cash === 'string' ? normalize(value.cash) : undefined
  if (!instrument || rate === null || perUnit === null || cash === undefined)
    return 'replay 的品种、佣金、初始资金不合法'
  if (!isTime(value.start) || !isTime(value.lastTime)) return 'replay 的起点、最后一刻要是时间'
  if (value.endedAt !== null && !isTime(value.endedAt)) return 'replay.endedAt 要是时间或 null'
  const slippage = value.slippageTicks
  if (typeof slippage !== 'number' || !Number.isInteger(slippage) || slippage < 0 || slippage > 100)
    return 'replay.slippageTicks 是 0 到 100 的整数'
  return {
    instrument,
    start: value.start,
    cash,
    commissionRate: rate,
    commissionPerUnit: perUnit,
    slippageTicks: slippage,
    limitTouchFills: value.limitTouchFills === true,
    ...(value.fidelity === 'bar' ? { fidelity: 'bar' as const } : {}),
    lastTime: value.lastTime,
    endedAt: value.endedAt === null ? null : (value.endedAt as number),
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null
const optText = (value: unknown, max: number): string | null | undefined =>
  value === undefined || value === null ? null : typeof value === 'string' && value.length <= max ? value : undefined

const isAdapter = (origin: Origin) => origin.startsWith('adapter:')

/** 谁能往哪种来源的账户里写成交、委托、资金流水。 */
function canWrite(source: AccountSource, origin: Origin): boolean {
  if (source === 'manual') return origin === 'ui' || origin === 'agent'
  if (source === 'import') return origin === 'ui' || origin === 'import' || origin === 'agent'
  return isAdapter(origin)
}

function writeDenied(account: Account, origin: Origin): string | null {
  if (account.archivedAt !== null) return `账户「${account.name}」已归档`
  if (canWrite(account.source, origin)) return null
  return account.source === 'manual' || account.source === 'import'
    ? `账户「${account.name}」（${account.source}）不接受这个来源的写入`
    : `账户「${account.name}」（${account.source}）的记录只由适配器写入，不能手工改`
}

// ---- 成交的校验与去重 ----

function parseFees(value: unknown, where: string): Fee[] | string {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 8) return `${where}：fees 要是不超过 8 项的数组`
  const out: Fee[] = []
  for (const entry of value) {
    if (!isRecord(entry)) return `${where}：fees 的每一项要有 kind、amount、currency`
    const amount = normalize(entry.amount)
    const currency = text(entry.currency, 16)
    const kind = (entry.kind ?? 'commission') as FeeKind
    if (amount === null || !currency || !['commission', 'tax', 'exchange', 'other'].includes(kind))
      return `${where}：手续费不合法（amount 是十进制字符串，currency 非空）`
    out.push({ kind, amount, currency })
  }
  return out
}

type ParsedTrade = Omit<Trade, 'id' | 'batchId' | 'origin' | 'seq' | 'rev' | 'deletedAt' | 'dedupeKey' | 'accountId'>

function parseTrade(
  input: unknown,
  where: string,
  account: Account,
  data: LedgerData,
  now: number,
  extraSpecs: ReadonlyMap<string, InstrumentSpec>,
): ParsedTrade | string {
  if (!isRecord(input)) return `${where}：不是对象`
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument) return `${where}：缺 instrument`
  const spec = data.instruments.get(instrument) ?? extraSpecs.get(instrument)
  if (!spec) return `${where}：台账里没有品种 ${instrument} 的规格，先 instrument.upsert`
  if (input.side !== 'buy' && input.side !== 'sell') return `${where}：side 是 buy 或 sell`
  const qty = normalize(input.qty)
  const price = normalize(input.price)
  if (qty === null || !parseDec(qty)?.gt(0)) return `${where}：qty 要是大于 0 的十进制字符串`
  if (price === null || !parseDec(price)?.gt(0)) return `${where}：price 要是大于 0 的十进制字符串`
  if (!isMultiple(parseDec(qty)!, parseDec(spec.qtyStep)!))
    return `${where}：qty ${qty} 不是数量步长 ${spec.qtyStep} 的整数倍`
  if (!isMultiple(parseDec(price)!, parseDec(spec.tickSize)!))
    return `${where}：price ${price} 不是最小价位 ${spec.tickSize} 的整数倍`
  if (typeof input.time !== 'number' || !Number.isSafeInteger(input.time) || input.time <= 0)
    return `${where}：time 是 UTC 毫秒时间戳`
  if (input.time > now + FUTURE_SKEW) return `${where}：成交时间在未来`
  const fees = parseFees(input.fees, where)
  if (typeof fees === 'string') return fees
  const positionSide = (input.positionSide ?? null) as PositionSide | null
  if (positionSide !== null && !['long', 'short', 'both'].includes(positionSide)) return `${where}：positionSide 不合法`
  if (account.positionMode === 'hedge' && positionSide !== 'long' && positionSide !== 'short')
    return `${where}：对冲账户的成交要写 positionSide（long 或 short）`
  const liquidity = (input.liquidity ?? null) as 'maker' | 'taker' | null
  if (liquidity !== null && liquidity !== 'maker' && liquidity !== 'taker') return `${where}：liquidity 不合法`
  const effectHint = (input.effectHint ?? null) as 'open' | 'close' | null
  if (effectHint !== null && effectHint !== 'open' && effectHint !== 'close') return `${where}：effectHint 不合法`
  const kind = input.kind ?? 'fill'
  if (kind !== 'fill' && kind !== 'opening') return `${where}：kind 是 fill 或 opening`
  const execId = optText(input.execId, MAX_ID)
  const orderId = optText(input.orderId, MAX_ID)
  const note = optText(input.note, MAX_NOTE)
  const playbookId = optText(input.playbookId, MAX_ID)
  if (execId === undefined || orderId === undefined || note === undefined || playbookId === undefined)
    return `${where}：execId、orderId、note、playbookId 是不超长的字符串`
  return {
    instrument,
    kind,
    side: input.side,
    qty,
    price,
    time: input.time,
    execId,
    orderId,
    fees,
    liquidity,
    positionSide,
    effectHint,
    note: note ?? '',
    playbookId,
  }
}

/** 有交易所成交号用成交号；没有就用字段拼的键，加上「文件里第几条完全相同的」，这样同一份文件再导入能一条条对上，文件里确实重复的两笔仍是两笔。 */
function dedupeKeyOf(trade: ParsedTrade, ordinal: number): string {
  if (trade.execId) return `exec:${trade.instrument}:${trade.execId}`
  return `h:${trade.instrument}|${trade.time}|${trade.side}|${trade.price}|${trade.qty}|${trade.orderId ?? ''}|${ordinal}`
}

const sameFact = (a: Trade, b: ParsedTrade) =>
  a.price === b.price && a.qty === b.qty && a.side === b.side && a.time === b.time

function specFrom(input: unknown, existing: InstrumentSpec | undefined, where: string): InstrumentSpec | string {
  if (!isRecord(input)) return `${where}：规格不是对象`
  const ref = text(input.ref, MAX_ID)
  const base = text(input.base, 16)
  const quote = text(input.quote, 16)
  if (!ref || !base || !quote) return `${where}：规格要有 ref、base、quote`
  if (!INSTRUMENT_KINDS.includes(input.kind as InstrumentKind))
    return `${where}：kind 是 ${INSTRUMENT_KINDS.join('、')}`
  const kind = input.kind as InstrumentKind
  const tickSize = normalize(input.tickSize ?? '0')
  const contractSize = normalize(input.contractSize ?? '1')
  const qtyStep = normalize(input.qtyStep ?? '0')
  if (tickSize === null || parseDec(tickSize)!.lt(0))
    return `${where}：tickSize 是不小于 0 的十进制字符串（0 是不知道）`
  if (contractSize === null || !parseDec(contractSize)!.gt(0)) return `${where}：contractSize 要大于 0`
  if (qtyStep === null || parseDec(qtyStep)!.lt(0)) return `${where}：qtyStep 是不小于 0 的十进制字符串（0 是不校验）`
  const allowShort = typeof input.allowShort === 'boolean' ? input.allowShort : kind !== 'spot' && kind !== 'stock'
  return {
    ref,
    kind,
    base,
    quote,
    tickSize,
    contractSize,
    qtyStep,
    allowShort,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
}

const emptyBatchIds = (): Batch['ids'] => ({
  trades: [],
  orders: [],
  cashflows: [],
  intents: [],
  strategyVersions: [],
  accountSnapshots: [],
  reconcileRuns: [],
})

function newBatch(
  ctx: ActionContext,
  actionType: string,
  accountId: string,
  ids: Batch['ids'],
  added: number,
  skipped: number,
  file: FileMeta | null,
): Batch {
  return {
    id: `b-${ctx.newId()}`,
    time: ctx.now,
    origin: ctx.origin,
    ...(ctx.agent ? { agent: ctx.agent } : {}),
    actionType,
    accountId,
    // Agent 补录先不算数，人工接受后才进持仓与统计
    state: ctx.origin === 'agent' ? 'pending' : 'applied',
    added,
    skipped,
    file,
    ids,
    rev: 0,
    deletedAt: null,
  }
}

const dead = <T extends { deletedAt: number | null }>(record: T, now: number): T => ({ ...record, deletedAt: now })
/** 批次名下还活着的记录，写成墓碑。 */
const removeAll = <T extends { deletedAt: number | null }>(map: Map<string, T>, ids: string[], now: number): T[] =>
  ids.flatMap((id) => {
    const record = map.get(id)
    return record ? [dead(record, now)] : []
  })

function addTrades(
  data: LedgerData,
  action: { account: string; trades: TradeInput[] } & {
    type: string
    file?: FileMeta
    instruments?: InstrumentInput[]
  },
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  const account = data.accounts.get(action.account)
  if (!account) return fail('没有这个账户')
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (action.type === 'import.commit' && account.source !== 'import') return fail('导入只能进「导入」来源的账户')
  if (!Array.isArray(action.trades) || action.trades.length === 0) return fail('没有成交')
  if (action.trades.length > MAX_ROWS) return fail(`一次最多 ${MAX_ROWS} 笔`)

  const extraSpecs = new Map<string, InstrumentSpec>()
  const newSpecs: InstrumentSpec[] = []
  for (const input of action.instruments ?? []) {
    const ref = isRecord(input) ? text(input.ref, MAX_ID) : null
    if (ref && data.instruments.has(ref)) continue
    const spec = specFrom(input, undefined, `品种 ${ref ?? '?'}`)
    if (typeof spec === 'string') return fail(spec)
    extraSpecs.set(spec.ref, spec)
    newSpecs.push(spec)
  }

  const trades: Trade[] = []
  const ids: string[] = []
  const batch = `b-${ctx.newId()}`
  const seen = new Map<string, number>()
  const claimed = new Set<string>()
  let skipped = 0
  let conflicts = 0
  let seq = data.seq
  const errors: string[] = []
  for (let index = 0; index < action.trades.length; index += 1) {
    const parsed = parseTrade(action.trades[index], `第 ${index + 1} 笔`, account, data, ctx.now, extraSpecs)
    if (typeof parsed === 'string') {
      if (errors.length < 3) errors.push(parsed)
      continue
    }
    const identical = `${parsed.instrument}|${parsed.time}|${parsed.side}|${parsed.price}|${parsed.qty}|${parsed.orderId ?? ''}`
    const ordinal = seen.get(identical) ?? 0
    seen.set(identical, ordinal + 1)
    const key = dedupeKeyOf(parsed, ordinal)
    const existingId = data.dedupe.get(dedupeIndexKey(account.id, key))
    const existing = existingId ? data.trades.get(existingId) : undefined
    if (existing || claimed.has(key)) {
      if (existing && !sameFact(existing, parsed)) conflicts += 1
      else skipped += 1
      continue
    }
    claimed.add(key)
    seq += 1
    const id = `t-${ctx.newId()}`
    ids.push(id)
    trades.push({
      ...parsed,
      id,
      accountId: account.id,
      seq,
      batchId: batch,
      origin: ctx.origin,
      dedupeKey: key,
      rev: 0,
      deletedAt: null,
    })
  }
  if (errors.length) return fail(`${errors.join('；')}${errors.length === 3 ? '……' : ''}（整批没有写入）`)
  if (trades.length === 0) {
    return done(
      {},
      {
        skipped,
        conflicts,
        added: 0,
        message: conflicts
          ? `${conflicts} 笔与已有记录冲突（同一成交号但价格或数量不同），没有写入`
          : '全部是重复的，没有新增',
      },
    )
  }
  const batchRecord = newBatch(
    ctx,
    action.type,
    account.id,
    { ...emptyBatchIds(), trades: ids },
    trades.length,
    skipped,
    action.file ?? null,
  )
  batchRecord.id = batch
  const pending = batchRecord.state === 'pending'
  return done(
    { instruments: newSpecs, trades, batches: [batchRecord] },
    {
      batchId: batch,
      added: trades.length,
      skipped,
      conflicts,
      message: `${pending ? '待确认：' : ''}新增 ${trades.length} 笔${skipped ? `，跳过重复 ${skipped} 笔` : ''}${conflicts ? `，${conflicts} 笔冲突未写入` : ''}`,
    },
  )
}

function parseOrder(
  input: unknown,
  where: string,
  data: LedgerData,
  ctx: ActionContext,
): Omit<Order, 'id' | 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'> | string {
  if (!isRecord(input)) return `${where}：不是对象`
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument || !data.instruments.has(instrument))
    return `${where}：台账里没有这个品种的规格，先 instrument.upsert`
  if (input.side !== 'buy' && input.side !== 'sell') return `${where}：side 是 buy 或 sell`
  if (!['market', 'limit', 'stop', 'stop_limit'].includes(input.type as string)) return `${where}：type 不合法`
  if (!['working', 'partial', 'filled', 'canceled', 'rejected', 'expired'].includes(input.state as string))
    return `${where}：state 不合法`
  const state = input.state as OrderState
  if (!TERMINAL_ORDER_STATES.includes(state) && !isAdapter(ctx.origin))
    return `${where}：挂单（working、partial）只由适配器写，台账只记已经发生的事`
  const qty = normalize(input.qty)
  if (qty === null || !parseDec(qty)?.gt(0)) return `${where}：qty 要大于 0`
  const optional = (value: unknown): string | null | undefined =>
    value === undefined || value === null ? null : (normalize(value) ?? undefined)
  const price = optional(input.price)
  const stopPrice = optional(input.stopPrice)
  const avgPrice = optional(input.avgPrice)
  const filledQty = input.filledQty === undefined ? '0' : normalize(input.filledQty)
  if (price === undefined || stopPrice === undefined || avgPrice === undefined || filledQty === null)
    return `${where}：price、stopPrice、avgPrice、filledQty 是十进制字符串`
  if (typeof input.createdAt !== 'number' || !Number.isSafeInteger(input.createdAt))
    return `${where}：createdAt 是 UTC 毫秒`
  const endedAt = typeof input.endedAt === 'number' ? input.endedAt : null
  const comment = optText(input.comment, MAX_NOTE)
  const tif = optText(input.tif, 16)
  const exchangeOrderId = optText(input.exchangeOrderId, MAX_ID)
  if (comment === undefined || tif === undefined || exchangeOrderId === undefined)
    return `${where}：comment、tif、exchangeOrderId 要是字符串`
  const by = input.by === undefined || input.by === null ? null : (input.by as IntentBy)
  if (by !== null && !INTENT_BYS.includes(by)) return `${where}：by 是 ${INTENT_BYS.join('、')}`
  const intentId = input.intentId === undefined || input.intentId === null ? null : text(input.intentId, MAX_ID)
  const clientId = input.clientId === undefined || input.clientId === null ? null : text(input.clientId, MAX_ID)
  if (intentId === null && input.intentId !== undefined && input.intentId !== null)
    return `${where}：intentId 要是不超过 ${MAX_ID} 字的字符串`
  if (clientId === null && input.clientId !== undefined && input.clientId !== null)
    return `${where}：clientId 要是不超过 ${MAX_ID} 字的字符串`
  if (intentId !== null && !data.intents.has(intentId)) return `${where}：没有这条意图（${intentId}），先 intent.add`
  return {
    ...(by !== null ? { by } : {}),
    ...(intentId !== null ? { intentId } : {}),
    ...(clientId !== null ? { clientId } : {}),
    instrument,
    side: input.side,
    type: input.type as OrderType,
    tif,
    qty,
    price,
    stopPrice,
    state,
    filledQty,
    avgPrice,
    createdAt: input.createdAt,
    endedAt,
    exchangeOrderId,
    comment: comment ?? '',
  }
}

const CASHFLOW_KINDS: readonly CashflowKind[] = [
  'deposit',
  'withdraw',
  'funding',
  'interest',
  'dividend',
  'fee_adjust',
  'other',
]

function parseCashflow(
  input: unknown,
  where: string,
  data: LedgerData,
  now: number,
): Omit<Cashflow, 'id' | 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'> | string {
  if (!isRecord(input)) return `${where}：不是对象`
  if (!CASHFLOW_KINDS.includes(input.kind as CashflowKind)) return `${where}：kind 是 ${CASHFLOW_KINDS.join('、')}`
  const kind = input.kind as CashflowKind
  const currency = text(input.currency, 16)
  const amount = normalize(input.amount)
  if (!currency || amount === null || parseDec(amount)!.isZero())
    return `${where}：currency 非空，amount 是不为 0 的十进制字符串（进账为正）`
  if (typeof input.time !== 'number' || !Number.isSafeInteger(input.time) || input.time <= 0)
    return `${where}：time 是 UTC 毫秒`
  if (input.time > now + FUTURE_SKEW) return `${where}：时间在未来`
  const instrument = input.instrument === undefined || input.instrument === null ? null : text(input.instrument, MAX_ID)
  if (kind === 'funding' && (!instrument || !data.instruments.has(instrument)))
    return `${where}：资金费要写 instrument（台账里有的品种）`
  const note = optText(input.note, MAX_NOTE)
  if (note === undefined) return `${where}：note 要是字符串`
  return { time: input.time, kind, currency, amount, instrument, note: note ?? '' }
}

function addSimple<K extends 'orders' | 'cashflows'>(
  data: LedgerData,
  kind: K,
  accountId: string,
  list: unknown,
  ctx: ActionContext,
  actionType: string,
): { changes: Changes; result: LedgerResult } {
  const account = data.accounts.get(accountId)
  if (!account) return fail('没有这个账户')
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (!Array.isArray(list) || list.length === 0) return fail('没有记录')
  if (list.length > MAX_ROWS) return fail(`一次最多 ${MAX_ROWS} 条`)
  const batch = `b-${ctx.newId()}`
  const records: (Order | Cashflow)[] = []
  for (let index = 0; index < list.length; index += 1) {
    const where = `第 ${index + 1} 条`
    const base = { accountId, batchId: batch, origin: ctx.origin, rev: 0, deletedAt: null }
    if (kind === 'orders') {
      const parsed = parseOrder(list[index], where, data, ctx)
      if (typeof parsed === 'string') return fail(parsed)
      records.push({ ...parsed, ...base, id: `o-${ctx.newId()}` })
    } else {
      const parsed = parseCashflow(list[index], where, data, ctx.now)
      if (typeof parsed === 'string') return fail(parsed)
      records.push({ ...parsed, ...base, id: `c-${ctx.newId()}` })
    }
  }
  const ids = emptyBatchIds()
  ids[kind].push(...records.map((record) => record.id))
  const batchRecord = newBatch(ctx, actionType, accountId, ids, records.length, 0, null)
  batchRecord.id = batch
  return done({ [kind]: records, batches: [batchRecord] } as Changes, {
    batchId: batch,
    ids: records.map((record) => record.id),
    ...(records.length === 1 ? { id: records[0].id } : {}),
    added: records.length,
    message: `${batchRecord.state === 'pending' ? '待确认：' : ''}新增 ${records.length} 条`,
  })
}

function updateOrders(
  data: LedgerData,
  updates: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (!isAdapter(ctx.origin)) return fail('改委托只由适配器做（挂单的状态是场所的状态）')
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_ROWS) return fail('没有指定要改的委托')
  const out: Order[] = []
  const touched = new Map<string, Order>()
  for (const entry of updates as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.patch)) return fail('更新要有 id 与 patch')
    const order = touched.get(entry.id) ?? data.orders.get(entry.id)
    if (!order) return fail(`没有这张委托：${entry.id}`)
    const account = data.accounts.get(order.accountId)
    if (!account) return fail('委托所属的账户不存在')
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    if (TERMINAL_ORDER_STATES.includes(order.state)) return fail(`委托 ${order.id} 已结束（${order.state}），不能再改`)
    const patch = entry.patch
    const next: Order = { ...order }
    if (patch.state !== undefined) {
      if (!['working', 'partial', 'filled', 'canceled', 'rejected', 'expired'].includes(patch.state as string))
        return fail('state 不合法')
      next.state = patch.state as OrderState
    }
    for (const field of ['qty', 'filledQty'] as const) {
      if (patch[field] === undefined) continue
      const value = normalize(patch[field])
      if (value === null || parseDec(value)!.lt(0) || (field === 'qty' && !parseDec(value)!.gt(0)))
        return fail(`${field} 是十进制字符串（qty 大于 0）`)
      next[field] = value
    }
    for (const field of ['price', 'stopPrice', 'avgPrice'] as const) {
      if (patch[field] === undefined) continue
      const value = patch[field] === null ? null : normalize(patch[field])
      if (patch[field] !== null && value === null) return fail(`${field} 是十进制字符串或 null`)
      next[field] = value
    }
    if (patch.endedAt !== undefined) {
      if (patch.endedAt !== null && (typeof patch.endedAt !== 'number' || !Number.isSafeInteger(patch.endedAt)))
        return fail('endedAt 是 UTC 毫秒或 null')
      next.endedAt = patch.endedAt as number | null
    }
    if (patch.comment !== undefined) {
      const comment = optText(patch.comment, MAX_NOTE)
      if (comment === undefined) return fail('comment 不超过 500 字')
      next.comment = comment ?? ''
    }
    if (patch.exchangeOrderId !== undefined) {
      const ref = patch.exchangeOrderId === null ? null : text(patch.exchangeOrderId, MAX_ID + 8)
      if (patch.exchangeOrderId !== null && ref === null) return fail('exchangeOrderId 不合法')
      next.exchangeOrderId = ref
    }
    if (parseDec(next.filledQty)!.gt(parseDec(next.qty)!)) return fail('已成交量不能大于委托量')
    touched.set(next.id, next)
    out.push(next)
  }
  return done({ orders: [...touched.values()] }, { message: `更新 ${touched.size} 张委托` })
}

function deleteSimple(
  data: LedgerData,
  kind: 'trades' | 'orders' | 'cashflows',
  ids: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent') return fail('Agent 只能补录，不能删记录；请在界面上删')
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string'))
    return fail('没有指定要删的记录')
  const map = data[kind] as Map<string, Trade | Order | Cashflow>
  const removed: (Trade | Order | Cashflow)[] = []
  for (const id of ids as string[]) {
    const record = map.get(id)
    if (!record) return fail(`没有这条记录：${id}`)
    const account = data.accounts.get(record.accountId)
    if (!account) return fail('记录所属的账户不存在')
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    removed.push(kind === 'trades' ? { ...dead(record as Trade, ctx.now), dedupeKey: null } : dead(record, ctx.now))
  }
  return done({ [kind]: removed } as Changes, { message: `删除 ${removed.length} 条` })
}

function batchAction(
  data: LedgerData,
  type: 'batch.undo' | 'batch.accept' | 'batch.reject',
  batchId: string,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent') return fail('Agent 不能确认、撤销批次')
  const batch = data.batches.get(batchId)
  if (!batch) return fail('没有这个批次')
  const account = data.accounts.get(batch.accountId)
  if (account) {
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
  }
  if (type === 'batch.accept') {
    if (batch.state !== 'pending') return fail('这个批次不在待确认')
    return done({ batches: [{ ...batch, state: 'applied' }] }, { batchId, message: `已接受 ${batch.added} 条` })
  }
  const required = type === 'batch.undo' ? 'applied' : 'pending'
  if (batch.state !== required) return fail(type === 'batch.undo' ? '只能撤销已应用的批次' : '只能拒绝待确认的批次')
  const trades = batch.ids.trades.flatMap((id) => {
    const trade = data.trades.get(id)
    return trade ? [{ ...dead(trade, ctx.now), dedupeKey: null }] : []
  })
  const orders = batch.ids.orders.flatMap((id) => (data.orders.get(id) ? [dead(data.orders.get(id)!, ctx.now)] : []))
  const cashflows = batch.ids.cashflows.flatMap((id) =>
    data.cashflows.get(id) ? [dead(data.cashflows.get(id)!, ctx.now)] : [],
  )
  const intents = removeAll(data.intents, batch.ids.intents, ctx.now)
  const strategyVersions = removeAll(data.strategyVersions, batch.ids.strategyVersions, ctx.now)
  const accountSnapshots = removeAll(data.accountSnapshots, batch.ids.accountSnapshots, ctx.now)
  const reconcileRuns = removeAll(data.reconcileRuns, batch.ids.reconcileRuns, ctx.now)
  const state = type === 'batch.undo' ? 'undone' : 'rejected'
  const removed =
    trades.length +
    orders.length +
    cashflows.length +
    intents.length +
    strategyVersions.length +
    accountSnapshots.length +
    reconcileRuns.length
  return done(
    {
      trades,
      orders,
      cashflows,
      intents,
      strategyVersions,
      accountSnapshots,
      reconcileRuns,
      batches: [{ ...batch, state }],
    },
    { batchId, message: `${state === 'undone' ? '已撤销' : '已拒绝'}，${removed} 条记录去掉` },
  )
}

/** 剧本的名字不重名（不分大小写）；除了 except 自己。 */
const nameTaken = (data: LedgerData, name: string, except?: string) =>
  [...data.playbooks.values()].some((p) => p.id !== except && p.name.toLowerCase() === name.toLowerCase())

function playbookAction(
  data: LedgerData,
  action: Extract<LedgerAction, { type: 'playbook.create' | 'playbook.update' | 'playbook.delete' }>,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin !== 'ui') return fail('剧本只能在界面上建、改、删')
  if (action.type === 'playbook.delete') {
    const playbook = data.playbooks.get(action.id)
    if (!playbook) return fail('没有这个剧本')
    const trades = [...data.trades.values()].filter((t) => t.playbookId === playbook.id)
    const reviews = [...data.tripReviews.values()].filter((r) => r.playbookId === playbook.id)
    return done(
      {
        playbooks: [dead(playbook, ctx.now)],
        trades: trades.map((t) => ({ ...t, playbookId: null })),
        tripReviews: reviews.map((r) => ({ ...r, playbookId: null })),
      },
      { message: `已删剧本「${playbook.name}」，${trades.length} 笔成交、${reviews.length} 份复盘不再属于任何剧本` },
    )
  }
  const patch = action.type === 'playbook.create' ? action : action.patch
  const existing = action.type === 'playbook.update' ? data.playbooks.get(action.id) : undefined
  if (action.type === 'playbook.update' && !existing) return fail('没有这个剧本')
  const name = patch.name === undefined && existing ? existing.name : text(patch.name, MAX_NAME)
  if (!name) return fail('剧本要有名字（1 到 64 个字）')
  if (nameTaken(data, name, existing?.id)) return fail(`已经有叫「${name}」的剧本`)
  const icon = patch.icon === undefined ? (existing?.icon ?? '') : patch.icon
  const description = patch.description === undefined ? (existing?.description ?? '') : patch.description
  if (typeof icon !== 'string' || icon.trim().length > 16) return fail('图标是一个表情符号')
  if (typeof description !== 'string' || description.length > MAX_NOTE) return fail('说明不超过 500 字')
  if (!existing && data.playbooks.size >= MAX_PLAYBOOKS) return fail(`最多 ${MAX_PLAYBOOKS} 个剧本`)
  const playbook: Playbook = {
    id: existing?.id ?? `p-${ctx.newId()}`,
    name,
    icon: icon.trim(),
    description,
    createdAt: existing?.createdAt ?? ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done({ playbooks: [playbook] }, { id: playbook.id, message: `${existing ? '已改' : '已建'}剧本「${name}」` })
}

/** 标签的名字在同一组里不重名（不分大小写）；除了 except 自己。 */
const tagNameTaken = (data: LedgerData, group: TagGroup, name: string, except?: string) =>
  [...data.tags.values()].some(
    (t) => t.id !== except && t.group === group && t.name.toLowerCase() === name.toLowerCase(),
  )

function tagAction(
  data: LedgerData,
  action: Extract<LedgerAction, { type: 'tag.create' | 'tag.update' | 'tag.delete' }>,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin !== 'ui') return fail('标签（错误类型）只能在界面上建、改、删')
  if (action.type === 'tag.delete') {
    const tag = data.tags.get(action.id)
    if (!tag) return fail('没有这个标签')
    const reviews = [...data.tripReviews.values()].filter((r) => r.tagIds.includes(tag.id))
    return done(
      {
        tags: [dead(tag, ctx.now)],
        tripReviews: reviews.map((r) => ({ ...r, tagIds: r.tagIds.filter((id) => id !== tag.id) })),
      },
      { message: `已删标签「${tag.name}」，${reviews.length} 份复盘不再带它` },
    )
  }
  const existing = action.type === 'tag.update' ? data.tags.get(action.id) : undefined
  if (action.type === 'tag.update' && !existing) return fail('没有这个标签')
  const patch = action.type === 'tag.create' ? action : action.patch
  const group = action.type === 'tag.create' ? (action.group ?? 'mistake') : existing!.group
  if (!TAG_GROUPS.includes(group)) return fail(`标签的组是 ${TAG_GROUPS.join(' 或 ')}`)
  const name = patch.name === undefined && existing ? existing.name : text(patch.name, MAX_NAME)
  if (!name) return fail('标签要有名字（1 到 64 个字）')
  if (tagNameTaken(data, group, name, existing?.id)) return fail(`已经有叫「${name}」的标签`)
  const description = patch.description === undefined ? (existing?.description ?? '') : patch.description
  if (typeof description !== 'string' || description.length > MAX_NOTE) return fail('说明不超过 500 字')
  if (!existing && data.tags.size >= MAX_TAGS) return fail(`最多 ${MAX_TAGS} 个标签`)
  const tag: Tag = {
    id: existing?.id ?? `tg-${ctx.newId()}`,
    group,
    name,
    description,
    createdAt: existing?.createdAt ?? ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done({ tags: [tag] }, { id: tag.id, message: `${existing ? '已改' : '已建'}标签「${name}」` })
}

// ---- 意图、策略版本、账户快照、对账记录（#429） ----
// 四类记录的写入形状一样：add 一批（挂一个批次，撤销批次时一起去掉）、update 补证据、delete 软删。
// 谁能写同成交：live / sim / replay 账户只由适配器写，手工、导入账户由界面、导入器写。Agent 一概不写：这四类是系统自己记的事实
// （谁决定、净值、对过账），不是 Agent 补录的账。

type ProvKind = 'intents' | 'strategyVersions' | 'accountSnapshots' | 'reconcileRuns'
type ProvRecord = Intent | StrategyVersion | AccountSnapshot | ReconcileRun
type ProvBase = 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'

const PROV_LABEL: Record<ProvKind, string> = {
  intents: '意图',
  strategyVersions: '策略版本',
  accountSnapshots: '账户快照',
  reconcileRuns: '对账记录',
}
/** 意图 id 同时是发给交易所的客户端委托号（OKX clOrdId：大小写字母数字，最长 32 位，读自账单接口的说明，下单页待核对）。 */
const INTENT_ID = /^[A-Za-z0-9]{1,32}$/
const MAX_STRATEGY_ID = 48
const MAX_PARAMS = 100
const MAX_RULES = 50
const MAX_DIFFS = 10_000
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const optDecimal = (value: unknown): string | null | undefined =>
  value === undefined || value === null ? null : (normalize(value) ?? undefined)

function arrivalFrom(value: unknown, now: number): Arrival | null | string {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) return 'arrival 要是对象或 null'
  const bid = optDecimal(value.bid)
  const ask = optDecimal(value.ask)
  const last = optDecimal(value.last)
  const source = text(value.source, 32)
  if (!isTime(value.time) || value.time > now + FUTURE_SKEW) return 'arrival.time 要是 UTC 毫秒，不在未来'
  if (bid === undefined || ask === undefined || last === undefined || !source)
    return 'arrival 的 bid、ask、last 是十进制字符串或 null，source 非空'
  if ((bid === null) !== (ask === null)) return 'arrival 的买一卖一要么都有，要么都没有'
  for (const price of [bid, ask, last]) if (price !== null && !parseDec(price)!.gt(0)) return 'arrival 的价格要大于 0'
  return { time: value.time, bid, ask, last, source }
}

function planFrom(value: unknown): IntentPlan | null | string {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) return 'plan 要是对象或 null'
  const reason = typeof value.reason === 'string' && value.reason.length <= MAX_NOTE ? value.reason : null
  const entry = optDecimal(value.entry)
  const stop = optDecimal(value.stop)
  const target = optDecimal(value.target)
  const initialRisk = optDecimal(value.initialRisk)
  if (reason === null) return `plan.reason 要是不超过 ${MAX_NOTE} 字的字符串`
  if (entry === undefined || stop === undefined || target === undefined || initialRisk === undefined)
    return 'plan 的 entry、stop、target、initialRisk 是十进制字符串或 null'
  if (initialRisk !== null && !parseDec(initialRisk)!.gt(0))
    return 'plan.initialRisk 要大于 0（缺就写 null，R 倍数显示不可计算）'
  return { reason, entry, stop, target, initialRisk }
}

function requestFrom(value: unknown): IntentRequest | string {
  if (!isRecord(value)) return 'request 要是对象'
  if (value.side !== 'buy' && value.side !== 'sell') return 'request.side 是 buy 或 sell'
  if (!['market', 'limit', 'stop', 'stop_limit'].includes(value.type as string)) return 'request.type 不合法'
  const qty = normalize(value.qty)
  const price = optDecimal(value.price)
  const stopPrice = optDecimal(value.stopPrice)
  if (qty === null || !parseDec(qty)!.gt(0)) return 'request.qty 要大于 0'
  if (price === undefined || stopPrice === undefined) return 'request.price、stopPrice 是十进制字符串或 null'
  if (typeof value.reduceOnly !== 'boolean') return 'request.reduceOnly 要是布尔值'
  return { side: value.side, type: value.type as OrderType, qty, price, stopPrice, reduceOnly: value.reduceOnly }
}

type IntentFields = Omit<Intent, 'id' | ProvBase>

/** 谁决定、批准、策略这几组字段互相对得上。 */
function intentConsistency(fields: IntentFields, data: LedgerData): string | null {
  if (!INTENT_BYS.includes(fields.by)) return `by 是 ${INTENT_BYS.join('、')}`
  if (!INTENT_VERDICTS.includes(fields.verdict)) return `verdict 是 ${INTENT_VERDICTS.join('、')}`
  const assistant = fields.by === 'assistant_approved'
  if (assistant && !fields.agent) return 'assistant_approved 的意图要写是哪个助手提的（agent）'
  if (!assistant && (fields.agent || fields.approvedBy || fields.approvedAt !== null))
    return 'agent、approvedBy、approvedAt 只属于 assistant_approved'
  if ((fields.approvedBy === null) !== (fields.approvedAt === null)) return '批准人和批准时间要么都写，要么都不写'
  if (fields.verdict === 'approved' && (!assistant || fields.approvedBy === null))
    return 'verdict 是 approved 的意图要是 assistant_approved，并写批准人和时间'
  if (fields.by === 'strategy') {
    if (!fields.strategyId) return 'strategy 的意图要写策略编号（strategyId）'
    if (fields.strategyVersionId !== null) {
      const version = data.strategyVersions.get(fields.strategyVersionId)
      if (!version) return `没有这个策略版本（${fields.strategyVersionId}），先 strategyVersion.add`
      if (version.strategyId !== fields.strategyId) return '策略版本不属于这个策略编号'
    }
  } else if (fields.strategyId !== null || fields.strategyVersionId !== null)
    return '策略编号和版本只属于 strategy 的意图（人工单明写没有策略）'
  return null
}

function intentFrom(
  input: unknown,
  where: string,
  data: LedgerData,
  now: number,
): (IntentFields & { id: string | null }) | string {
  if (!isRecord(input)) return `${where}：不是对象`
  const id = input.id === undefined || input.id === null ? null : text(input.id, 32)
  if (
    (input.id !== undefined && input.id !== null && (id === null || !INTENT_ID.test(id))) ||
    (id && data.intents.has(id))
  )
    return `${where}：id 要是 1 到 32 位字母数字（它同时是发给交易所的客户端委托号），而且没用过`
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument) return `${where}：instrument 要有品种`
  if (!isTime(input.time) || input.time > now + FUTURE_SKEW) return `${where}：time 是 UTC 毫秒，不在未来`
  const request = requestFrom(input.request)
  if (typeof request === 'string') return `${where}：${request}`
  const arrival = arrivalFrom(input.arrival, now)
  if (typeof arrival === 'string') return `${where}：${arrival}`
  const plan = planFrom(input.plan)
  if (typeof plan === 'string') return `${where}：${plan}`
  const rules = input.rulesHit === undefined ? [] : input.rulesHit
  if (
    !Array.isArray(rules) ||
    rules.length > MAX_RULES ||
    rules.some((rule) => typeof rule !== 'string' || rule.length === 0 || rule.length > MAX_ID)
  )
    return `${where}：rulesHit 要是不超过 ${MAX_RULES} 条规则名的数组`
  const approvedAt = input.approvedAt === undefined || input.approvedAt === null ? null : input.approvedAt
  if (approvedAt !== null && !isTime(approvedAt)) return `${where}：approvedAt 要是 UTC 毫秒或 null`
  const fields: IntentFields = {
    instrument,
    time: input.time,
    by: input.by as IntentBy,
    agent: input.agent === undefined || input.agent === null ? null : text(input.agent, MAX_ID),
    approvedBy: input.approvedBy === undefined || input.approvedBy === null ? null : text(input.approvedBy, MAX_NAME),
    approvedAt,
    strategyId:
      input.strategyId === undefined || input.strategyId === null ? null : text(input.strategyId, MAX_STRATEGY_ID),
    strategyVersionId:
      input.strategyVersionId === undefined || input.strategyVersionId === null
        ? null
        : text(input.strategyVersionId, MAX_ID),
    verdict: input.verdict as IntentVerdict,
    rulesHit: rules as string[],
    request,
    arrival,
    plan,
  }
  for (const key of ['agent', 'approvedBy', 'strategyId', 'strategyVersionId'] as const) {
    const given = input[key]
    if (given !== undefined && given !== null && fields[key] === null) return `${where}：${key} 要是非空字符串`
  }
  const bad = intentConsistency(fields, data)
  return bad ? `${where}：${bad}` : { ...fields, id }
}

function versionFrom(
  input: unknown,
  where: string,
  now: number,
  versionOf: (id: string) => StrategyVersion | undefined,
): (Omit<StrategyVersion, ProvBase> & { id: string }) | string {
  if (!isRecord(input)) return `${where}：不是对象`
  const strategyId = text(input.strategyId, MAX_STRATEGY_ID)
  const engine = text(input.engine, 32)
  const fingerprint = text(input.fingerprint, 128)
  if (!strategyId || !engine || !fingerprint) return `${where}：strategyId、engine、fingerprint 要非空`
  if (!isTime(input.firstSeenAt) || input.firstSeenAt > now + FUTURE_SKEW)
    return `${where}：firstSeenAt 是 UTC 毫秒，不在未来`
  const params = paramsFrom(input.params)
  if (typeof params === 'string') return `${where}：${params}`
  const parentId = input.parentId === undefined || input.parentId === null ? null : text(input.parentId, MAX_ID)
  if (parentId === null && input.parentId !== undefined && input.parentId !== null)
    return `${where}：parentId 要是字符串或 null`
  if (parentId !== null) {
    const parent = versionOf(parentId)
    if (!parent) return `${where}：没有上一个版本（${parentId}）`
    if (parent.strategyId !== strategyId) return `${where}：上一个版本不是同一个策略编号`
  }
  // id = 策略编号 + 指纹缩写（调研 #428 第 3.2 节）：同一份代码加配置只有一个版本，再登记一次会撞上
  return {
    id: `${strategyId}@${fingerprint.slice(0, 12)}`,
    strategyId,
    engine,
    fingerprint,
    params,
    parentId,
    firstSeenAt: input.firstSeenAt,
  }
}

function paramsFrom(value: unknown): Record<string, string> | string {
  if (value === undefined || value === null) return {}
  if (!isRecord(value)) return 'params 要是键值对象'
  const entries = Object.entries(value)
  if (entries.length > MAX_PARAMS) return `params 最多 ${MAX_PARAMS} 项`
  const out: Record<string, string> = {}
  for (const [key, item] of entries) {
    if (key.length === 0 || key.length > MAX_NAME || typeof item !== 'string' || item.length > MAX_NOTE)
      return `params 的键不超过 ${MAX_NAME} 字，值是不超过 ${MAX_NOTE} 字的字符串`
    out[key] = item
  }
  return out
}

type SnapshotFields = Omit<AccountSnapshot, 'id' | ProvBase>

function snapshotFrom(input: unknown, where: string, now: number): SnapshotFields | string {
  if (!isRecord(input)) return `${where}：不是对象`
  if (!isTime(input.time) || input.time > now + FUTURE_SKEW) return `${where}：time 是 UTC 毫秒，不在未来`
  const equity = normalize(input.equity)
  const wallet = optDecimal(input.wallet)
  const unrealized = optDecimal(input.unrealized)
  const currency = text(input.currency, 16)
  if (equity === null || wallet === undefined || unrealized === undefined || !currency)
    return `${where}：equity 是十进制字符串，wallet、unrealized 是十进制字符串或 null，currency 非空`
  if (!SNAPSHOT_SOURCES.includes(input.source as SnapshotSource))
    return `${where}：source 是 ${SNAPSHOT_SOURCES.join('、')}`
  if (!SNAPSHOT_REASONS.includes(input.reason as SnapshotReason))
    return `${where}：reason 是 ${SNAPSHOT_REASONS.join('、')}`
  return {
    time: input.time,
    equity,
    wallet,
    unrealized,
    currency,
    source: input.source as SnapshotSource,
    reason: input.reason as SnapshotReason,
  }
}

type RunFields = Omit<ReconcileRun, 'id' | ProvBase>

function runFrom(input: unknown, where: string, now: number): RunFields | string {
  if (!isRecord(input)) return `${where}：不是对象`
  if (!isTime(input.from) || !isTime(input.to) || input.from > input.to)
    return `${where}：from、to 是 UTC 毫秒，from 不晚于 to`
  if (!isTime(input.at) || input.at > now + FUTURE_SKEW) return `${where}：at 是 UTC 毫秒，不在未来`
  const endpoint = text(input.endpoint, 128)
  if (!endpoint) return `${where}：endpoint 要写调的接口名`
  if (!RECONCILE_LAYERS.includes(input.layer as ReconcileLayer))
    return `${where}：layer 是 ${RECONCILE_LAYERS.join('、')}`
  const run: RunFields = {
    from: input.from,
    to: input.to,
    layer: input.layer as ReconcileLayer,
    status: input.status as ReconcileStatus,
    counts: input.counts as RunFields['counts'],
    diffs: (input.diffs === undefined ? [] : input.diffs) as ReconcileDiff[],
    at: input.at,
    endpoint,
  }
  const bad = runConsistency(run)
  return bad ? `${where}：${bad}` : run
}

function runConsistency(run: RunFields): string | null {
  if (!RECONCILE_STATUSES.includes(run.status)) return `status 是 ${RECONCILE_STATUSES.join('、')}`
  const counts = run.counts
  if (!isRecord(counts) || !isCount(counts.ours) || !isCount(counts.theirs) || !isCount(counts.matched))
    return 'counts 要有 ours、theirs、matched 三个非负整数'
  if (counts.matched > Math.min(counts.ours, counts.theirs)) return 'matched 不能比任何一边的条数多'
  if (!Array.isArray(run.diffs) || run.diffs.length > MAX_DIFFS) return `diffs 要是不超过 ${MAX_DIFFS} 条的数组`
  for (const diff of run.diffs) {
    if (!isRecord(diff) || !RECONCILE_DIFF_KINDS.includes(diff.kind))
      return `差异的 kind 是 ${RECONCILE_DIFF_KINDS.join('、')}`
    for (const key of ['ourId', 'theirId', 'field', 'ours', 'theirs'] as const)
      if (diff[key] !== null && (typeof diff[key] !== 'string' || (diff[key] as string).length > MAX_NOTE))
        return `差异的 ${key} 要是字符串或 null`
  }
  // 窗口超出保留期时记 incomplete，不记 ok：ok 必须真的对上，diff 必须有差异可查
  if (run.status === 'ok' && run.diffs.length > 0) return 'status 是 ok 就不该有差异'
  if (run.status === 'diff' && run.diffs.length === 0) return 'status 是 diff 要列出差异'
  return null
}

function addProvenance(
  data: LedgerData,
  kind: ProvKind,
  accountId: string,
  list: unknown,
  ctx: ActionContext,
  actionType: string,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent') return fail(`${PROV_LABEL[kind]}由网关、服务里的作业和界面记，Agent 不写`)
  const account = data.accounts.get(accountId)
  if (!account) return fail('没有这个账户')
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (!Array.isArray(list) || list.length === 0) return fail('没有记录')
  if (list.length > MAX_ROWS || data[kind].size + list.length > MAX_ROWS)
    return fail(`最多 ${MAX_ROWS} 条${PROV_LABEL[kind]}`)
  const batch = `b-${ctx.newId()}`
  const base = { accountId, batchId: batch, origin: ctx.origin, rev: 0, deletedAt: null }
  const records: ProvRecord[] = []
  const versions = new Map<string, StrategyVersion>()
  for (let index = 0; index < list.length; index += 1) {
    const where = `第 ${index + 1} 条`
    if (kind === 'intents') {
      const parsed = intentFrom(list[index], where, data, ctx.now)
      if (typeof parsed === 'string') return fail(parsed)
      const id = parsed.id ?? `i${ctx.newId().replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 32)
      if (records.some((record) => record.id === id)) return fail(`${where}：意图 id ${id} 在这一批里重复`)
      records.push({ ...parsed, ...base, id })
    } else if (kind === 'strategyVersions') {
      const parsed = versionFrom(list[index], where, ctx.now, (id) => versions.get(id) ?? data.strategyVersions.get(id))
      if (typeof parsed === 'string') return fail(parsed)
      if (data.strategyVersions.has(parsed.id) || versions.has(parsed.id))
        return fail(`${where}：策略版本 ${parsed.id} 已经登记过（同一份代码加配置只有一个版本）`)
      const record = { ...parsed, ...base }
      versions.set(record.id, record)
      records.push(record)
    } else if (kind === 'accountSnapshots') {
      const parsed = snapshotFrom(list[index], where, ctx.now)
      if (typeof parsed === 'string') return fail(parsed)
      records.push({ ...parsed, ...base, id: `s-${ctx.newId()}` })
    } else {
      const parsed = runFrom(list[index], where, ctx.now)
      if (typeof parsed === 'string') return fail(parsed)
      records.push({ ...parsed, ...base, id: `r-${ctx.newId()}` })
    }
  }
  const ids = emptyBatchIds()
  ids[kind].push(...records.map((record) => record.id))
  const batchRecord = newBatch(ctx, actionType, accountId, ids, records.length, 0, null)
  batchRecord.id = batch
  return done({ [kind]: records, batches: [batchRecord] } as Changes, {
    batchId: batch,
    ids: records.map((record) => record.id),
    ...(records.length === 1 ? { id: records[0].id } : {}),
    added: records.length,
    message: `${batchRecord.state === 'pending' ? '待确认：' : ''}新增 ${records.length} 条${PROV_LABEL[kind]}`,
  })
}

function updateProvenance(
  data: LedgerData,
  kind: ProvKind,
  updates: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent') return fail(`${PROV_LABEL[kind]}由网关、服务里的作业和界面记，Agent 不改`)
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_ROWS) return fail('没有指定要改的记录')
  const touched = new Map<string, ProvRecord>()
  for (const entry of updates as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.patch)) return fail('更新要有 id 与 patch')
    const record = touched.get(entry.id) ?? (data[kind] as Map<string, ProvRecord>).get(entry.id)
    if (!record) return fail(`没有这条${PROV_LABEL[kind]}：${entry.id}`)
    const account = data.accounts.get(record.accountId)
    if (!account) return fail('记录所属的账户不存在')
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    const patch = entry.patch
    const allowed: Record<ProvKind, readonly string[]> = {
      intents: ['verdict', 'rulesHit', 'approvedBy', 'approvedAt', 'arrival', 'plan', 'strategyVersionId'],
      strategyVersions: ['engine', 'params'],
      accountSnapshots: ['equity', 'wallet', 'unrealized', 'currency', 'source', 'reason'],
      reconcileRuns: ['status', 'counts', 'diffs'],
    }
    const stray = Object.keys(patch).find((key) => !allowed[kind].includes(key))
    if (stray) return fail(`${PROV_LABEL[kind]}的 ${stray} 不能改（可改：${allowed[kind].join('、')}）`)
    const next = patchProvenance(data, kind, record, patch, ctx.now)
    if (typeof next === 'string') return fail(next)
    touched.set(next.id, next)
  }
  return done({ [kind]: [...touched.values()] } as Changes, { message: `更新 ${touched.size} 条${PROV_LABEL[kind]}` })
}

/** 把补丁合进记录，再整条过一遍和新增同样的校验。 */
function patchProvenance(
  data: LedgerData,
  kind: ProvKind,
  record: ProvRecord,
  patch: Record<string, unknown>,
  now: number,
): ProvRecord | string {
  const merged = { ...record, ...patch }
  const keep = {
    id: record.id,
    accountId: record.accountId,
    batchId: record.batchId,
    origin: record.origin,
    rev: record.rev,
    deletedAt: null,
  }
  if (kind === 'intents') {
    const intent = record as Intent
    const arrival = patch.arrival === undefined ? intent.arrival : arrivalFrom(patch.arrival, now)
    const plan = patch.plan === undefined ? intent.plan : planFrom(patch.plan)
    if (typeof arrival === 'string') return arrival
    if (typeof plan === 'string') return plan
    if (patch.rulesHit !== undefined) {
      const rules = patch.rulesHit
      if (
        !Array.isArray(rules) ||
        rules.length > MAX_RULES ||
        rules.some((r) => typeof r !== 'string' || r.length === 0 || r.length > MAX_ID)
      )
        return `rulesHit 要是不超过 ${MAX_RULES} 条规则名的数组`
    }
    if (patch.approvedAt !== undefined && patch.approvedAt !== null && !isTime(patch.approvedAt))
      return 'approvedAt 要是 UTC 毫秒或 null'
    const next = { ...(merged as Intent), ...keep, arrival, plan }
    const bad = intentConsistency(next, data)
    return bad ?? next
  }
  if (kind === 'strategyVersions') {
    const params = patch.params === undefined ? (record as StrategyVersion).params : paramsFrom(patch.params)
    if (typeof params === 'string') return params
    const engine = patch.engine === undefined ? (record as StrategyVersion).engine : text(patch.engine, 32)
    if (!engine) return 'engine 要非空'
    return { ...(merged as StrategyVersion), ...keep, engine, params }
  }
  if (kind === 'accountSnapshots') {
    const s = record as AccountSnapshot
    const parsed = snapshotFrom({ ...s, ...patch }, '快照', Math.max(now, s.time))
    if (typeof parsed === 'string') return parsed
    return { ...s, ...parsed, ...keep }
  }
  const run = { ...(record as ReconcileRun), ...patch } as ReconcileRun
  const bad = runConsistency(run)
  return bad ?? { ...run, ...keep }
}

function deleteProvenance(
  data: LedgerData,
  kind: ProvKind,
  ids: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent') return fail(`${PROV_LABEL[kind]}由网关、服务里的作业和界面记，Agent 不删`)
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string'))
    return fail('没有指定要删的记录')
  const removed: ProvRecord[] = []
  for (const id of ids as string[]) {
    const record = (data[kind] as Map<string, ProvRecord>).get(id)
    if (!record) return fail(`没有这条${PROV_LABEL[kind]}：${id}`)
    const account = data.accounts.get(record.accountId)
    if (!account) return fail('记录所属的账户不存在')
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    removed.push(dead(record, ctx.now))
  }
  return done({ [kind]: removed } as Changes, { message: `删除 ${removed.length} 条${PROV_LABEL[kind]}` })
}

function reviewAction(
  data: LedgerData,
  action: Extract<LedgerAction, { type: 'review.set' | 'review.delete' }>,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin !== 'ui') return fail('交易复盘只能在界面上写、删')
  if (action.type === 'review.delete') {
    const review = data.tripReviews.get(action.id)
    if (!review) return fail('没有这份复盘')
    return done({ tripReviews: [dead(review, ctx.now)] }, { message: '已删复盘' })
  }
  const id = text(action.id, MAX_TRIP_ID)
  const account = data.accounts.get(String(action.account))
  if (!id || !account) return fail('复盘要写明是哪一笔交易（id）和它的账户')
  if (!id.startsWith(`${account.id}|`)) return fail('这笔交易不属于这个账户')
  if (!isRecord(action.patch)) return fail('patch 要是对象')
  const existing = data.tripReviews.get(id)
  if (existing && existing.accountId !== account.id) return fail('这笔交易不属于这个账户')
  const { note, playbookId, tagIds } = action.patch
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_REVIEW_NOTE))
    return fail(`复盘笔记不超过 ${MAX_REVIEW_NOTE} 字`)
  if (
    playbookId !== undefined &&
    playbookId !== null &&
    (typeof playbookId !== 'string' || !data.playbooks.has(playbookId))
  )
    return fail('没有这个剧本；先 playbook.create')
  if (tagIds !== undefined) {
    if (!Array.isArray(tagIds) || tagIds.length > MAX_REVIEW_TAGS) return fail(`错误类型最多挂 ${MAX_REVIEW_TAGS} 个`)
    if (new Set(tagIds).size !== tagIds.length) return fail('错误类型有重复')
    if (tagIds.some((tagId) => typeof tagId !== 'string' || !data.tags.has(tagId)))
      return fail('没有这个标签；先 tag.create')
  }
  if (!existing && data.tripReviews.size >= MAX_ROWS) return fail(`最多 ${MAX_ROWS} 份复盘`)
  const review: TripReview = {
    id,
    accountId: account.id,
    note: note ?? existing?.note ?? '',
    playbookId: playbookId === undefined ? (existing?.playbookId ?? null) : playbookId,
    tagIds: tagIds ?? existing?.tagIds ?? [],
    createdAt: existing?.createdAt ?? ctx.now,
    updatedAt: ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done({ tripReviews: [review] }, { id, message: existing ? '已改复盘' : '已写复盘' })
}

export function applyLedgerAction(
  data: LedgerData,
  action: LedgerAction,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (!isRecord(action) || typeof action.type !== 'string') return fail('动作不合法')
  switch (action.type) {
    case 'account.create': {
      const name = text(action.name, MAX_NAME)
      const currency = text(action.currency, 16)
      if (!name || !currency) return fail('账户要有名字（1 到 64 个字）和币种')
      const source = action.source ?? 'manual'
      if (!ACCOUNT_SOURCES.includes(source)) return fail(`来源是 ${ACCOUNT_SOURCES.join('、')}`)
      if (!isAdapter(ctx.origin) && source !== 'manual' && source !== 'import')
        return fail('模拟、回放、实盘的账户只由适配器创建')
      if (isAdapter(ctx.origin) && (source === 'manual' || source === 'import'))
        return fail('适配器不创建手工、导入账户')
      if (data.accounts.size >= MAX_ACCOUNTS) return fail(`最多 ${MAX_ACCOUNTS} 个账户`)
      const positionMode = action.positionMode ?? 'netting'
      const costMethod = action.costMethod ?? 'fifo'
      if (positionMode !== 'netting' && positionMode !== 'hedge') return fail('positionMode 是 netting 或 hedge')
      if (costMethod !== 'fifo' && costMethod !== 'average') return fail('costMethod 是 fifo 或 average')
      const external = action.external ?? null
      if (external !== null && (!isRecord(external) || !text(external.provider, 32) || !text(external.ref, MAX_ID)))
        return fail('external 要有 provider 与 ref')
      if (external !== null && source === 'manual') return fail('手工账户不带 external')
      let replay: ReplayMeta | null = null
      if (action.replay !== undefined) {
        if (!isAdapter(ctx.origin) || source !== 'replay') return fail('回放交易的设置只由适配器记在回放账户上')
        const parsed = replayMetaFrom(action.replay)
        if (typeof parsed === 'string') return fail(parsed)
        replay = parsed
      }
      const id = `a-${ctx.newId()}`
      const account: Account = {
        id,
        name,
        source,
        currency,
        positionMode,
        costMethod,
        external,
        ...(replay ? { replay } : {}),
        archivedAt: null,
        createdAt: ctx.now,
        rev: 0,
        deletedAt: null,
      }
      return done({ accounts: [account] }, { id, message: `已建账户「${name}」` })
    }
    case 'account.update': {
      const account = data.accounts.get(action.account)
      if (!account) return fail('没有这个账户')
      if (
        ctx.origin === 'agent' &&
        (action.patch.costMethod || action.patch.positionMode || action.patch.archived !== undefined)
      )
        return fail('Agent 不能改记账方法、持仓模式或归档；请在界面上改')
      const next: Account = { ...account }
      const patch = action.patch
      if (patch.name !== undefined) {
        const name = text(patch.name, MAX_NAME)
        if (!name) return fail('名字 1 到 64 个字')
        next.name = name
      }
      if (patch.costMethod !== undefined) {
        if (patch.costMethod !== 'fifo' && patch.costMethod !== 'average') return fail('costMethod 是 fifo 或 average')
        next.costMethod = patch.costMethod
      }
      if (patch.positionMode !== undefined) {
        if (patch.positionMode !== 'netting' && patch.positionMode !== 'hedge')
          return fail('positionMode 是 netting 或 hedge')
        if (
          patch.positionMode !== account.positionMode &&
          [...data.trades.values()].some((t) => t.accountId === account.id)
        )
          return fail('已经有成交的账户不能改持仓模式')
        next.positionMode = patch.positionMode
      }
      if (patch.archived !== undefined) next.archivedAt = patch.archived ? ctx.now : null
      if (patch.external !== undefined || patch.replay !== undefined) {
        if (!isAdapter(ctx.origin) || account.source !== 'replay') return fail('回放账户的绑定与进度只由适配器改')
        if (patch.external !== undefined) {
          const { external } = patch
          if (!isRecord(external) || !text(external.provider, 32) || !text(external.ref, MAX_ID))
            return fail('external 要有 provider 与 ref')
          next.external = { provider: external.provider as string, ref: external.ref as string }
        }
        if (patch.replay !== undefined) {
          if (!account.replay) return fail('这个账户没有回放交易的设置')
          const merged = replayMetaFrom({ ...account.replay, ...patch.replay })
          if (typeof merged === 'string') return fail(merged)
          next.replay = merged
        }
      }
      if (patch.margin !== undefined) {
        if (
          !isAdapter(ctx.origin) ||
          (account.source !== 'replay' && account.source !== 'sim' && account.source !== 'live')
        )
          return fail('保证金模式与杠杆只由适配器记在模拟、回放、实盘账户上')
        const setting = marginSettingFrom(patch.margin)
        if (typeof setting === 'string') return fail(setting)
        const rest = (account.margin ?? []).filter((item) => item.instrument !== setting.instrument)
        if (rest.length >= MAX_MARGIN_SETTINGS) return fail(`一个账户最多记 ${MAX_MARGIN_SETTINGS} 个品种的保证金设置`)
        next.margin = [...rest, setting]
      }
      return done({ accounts: [next] })
    }
    case 'account.delete': {
      if (ctx.origin !== 'ui') return fail('删账户只能在界面上做')
      const account = data.accounts.get(action.account)
      if (!account) return fail('没有这个账户')
      const trades = [...data.trades.values()].filter((t) => t.accountId === account.id)
      const orders = [...data.orders.values()].filter((o) => o.accountId === account.id)
      const cashflows = [...data.cashflows.values()].filter((c) => c.accountId === account.id)
      const batches = [...data.batches.values()].filter((b) => b.accountId === account.id)
      const reviews = [...data.tripReviews.values()].filter((r) => r.accountId === account.id)
      const ofAccount = <T extends { accountId: string }>(map: Map<string, T>) =>
        [...map.values()].filter((r) => r.accountId === account.id)
      const intents = ofAccount(data.intents)
      const strategyVersions = ofAccount(data.strategyVersions)
      const accountSnapshots = ofAccount(data.accountSnapshots)
      const reconcileRuns = ofAccount(data.reconcileRuns)
      if (
        trades.length +
          orders.length +
          cashflows.length +
          intents.length +
          strategyVersions.length +
          accountSnapshots.length +
          reconcileRuns.length >
          0 &&
        !action.withRecords
      )
        return fail('账户里还有记录；确认连记录一起删，要带 withRecords: true')
      return done(
        {
          accounts: [dead(account, ctx.now)],
          trades: trades.map((t) => ({ ...dead(t, ctx.now), dedupeKey: null })),
          orders: orders.map((o) => dead(o, ctx.now)),
          cashflows: cashflows.map((c) => dead(c, ctx.now)),
          batches: batches.map((b) => dead(b, ctx.now)),
          tripReviews: reviews.map((r) => dead(r, ctx.now)),
          intents: intents.map((r) => dead(r, ctx.now)),
          strategyVersions: strategyVersions.map((r) => dead(r, ctx.now)),
          accountSnapshots: accountSnapshots.map((r) => dead(r, ctx.now)),
          reconcileRuns: reconcileRuns.map((r) => dead(r, ctx.now)),
        },
        { message: `已删账户「${account.name}」` },
      )
    }
    case 'instrument.upsert': {
      if (ctx.origin === 'agent' && data.instruments.has(isRecord(action.spec) ? String(action.spec.ref) : ''))
        return fail('Agent 不能改已有品种的规格（会改变历史盈亏）；请在界面上改')
      const ref = isRecord(action.spec) ? text(action.spec.ref, MAX_ID) : null
      const spec = specFrom(action.spec, ref ? data.instruments.get(ref) : undefined, '品种规格')
      if (typeof spec === 'string') return fail(spec)
      return done({ instruments: [spec] }, { id: spec.ref })
    }
    case 'trade.add':
      return addTrades(data, action, ctx)
    case 'import.commit':
      return addTrades(data, { ...action, trades: action.rows }, ctx)
    case 'trade.update': {
      if (ctx.origin === 'agent') return fail('Agent 只能补录，不能改已有成交；请在界面上改')
      const trade = data.trades.get(action.id)
      if (!trade) return fail('没有这笔成交')
      const account = data.accounts.get(trade.accountId)
      if (!account) return fail('成交所属的账户不存在')
      const denied = writeDenied(account, ctx.origin)
      if (denied) return fail(denied)
      const parsed = parseTrade(
        { ...trade, ...action.patch, instrument: trade.instrument },
        '这笔成交',
        account,
        data,
        ctx.now,
        new Map(),
      )
      if (typeof parsed === 'string') return fail(parsed)
      const key = dedupeKeyOf(parsed, 0)
      const clash = data.dedupe.get(dedupeIndexKey(account.id, key))
      if (clash && clash !== trade.id) return fail('改完会和另一笔成交重复')
      const { id, accountId, seq, batchId, origin } = trade
      return done({
        trades: [{ ...parsed, id, accountId, seq, batchId, origin, dedupeKey: key, rev: trade.rev, deletedAt: null }],
      })
    }
    case 'trade.annotate': {
      const trade = data.trades.get(action.id)
      if (!trade) return fail('没有这笔成交')
      const note = action.note === undefined ? trade.note : optText(action.note, MAX_NOTE)
      const playbookId = action.playbookId === undefined ? trade.playbookId : optText(action.playbookId, MAX_ID)
      if (note === undefined || playbookId === undefined) return fail('备注不超过 500 字，剧本 id 不超过 64 字')
      if (
        action.playbookId !== undefined &&
        playbookId !== null &&
        !ctx.externalPlaybooks &&
        !data.playbooks.has(playbookId)
      )
        return fail('没有这个剧本；先 playbook.create')
      return done({ trades: [{ ...trade, note: note ?? '', playbookId }] })
    }
    case 'playbook.create':
    case 'playbook.update':
    case 'playbook.delete':
      return playbookAction(data, action, ctx)
    case 'tag.create':
    case 'tag.update':
    case 'tag.delete':
      return tagAction(data, action, ctx)
    case 'review.set':
    case 'review.delete':
      return reviewAction(data, action, ctx)
    case 'trade.delete':
      return deleteSimple(data, 'trades', action.ids, ctx)
    case 'order.add':
      return addSimple(data, 'orders', action.account, action.orders, ctx, action.type)
    case 'order.update':
      return updateOrders(data, action.updates, ctx)
    case 'order.delete':
      return deleteSimple(data, 'orders', action.ids, ctx)
    case 'cashflow.add':
      return addSimple(data, 'cashflows', action.account, action.cashflows, ctx, action.type)
    case 'cashflow.delete':
      return deleteSimple(data, 'cashflows', action.ids, ctx)
    case 'intent.add':
      return addProvenance(data, 'intents', action.account, action.intents, ctx, action.type)
    case 'intent.update':
      return updateProvenance(data, 'intents', action.updates, ctx)
    case 'intent.delete':
      return deleteProvenance(data, 'intents', action.ids, ctx)
    case 'strategyVersion.add':
      return addProvenance(data, 'strategyVersions', action.account, action.versions, ctx, action.type)
    case 'strategyVersion.update':
      return updateProvenance(data, 'strategyVersions', action.updates, ctx)
    case 'strategyVersion.delete':
      return deleteProvenance(data, 'strategyVersions', action.ids, ctx)
    case 'snapshot.add':
      return addProvenance(data, 'accountSnapshots', action.account, action.snapshots, ctx, action.type)
    case 'snapshot.update':
      return updateProvenance(data, 'accountSnapshots', action.updates, ctx)
    case 'snapshot.delete':
      return deleteProvenance(data, 'accountSnapshots', action.ids, ctx)
    case 'reconcile.add':
      return addProvenance(data, 'reconcileRuns', action.account, action.runs, ctx, action.type)
    case 'reconcile.update':
      return updateProvenance(data, 'reconcileRuns', action.updates, ctx)
    case 'reconcile.delete':
      return deleteProvenance(data, 'reconcileRuns', action.ids, ctx)
    case 'batch.undo':
    case 'batch.accept':
    case 'batch.reject':
      return batchAction(data, action.type, action.batch, ctx)
    default:
      return fail(`没有这个动作：${String((action as { type: unknown }).type)}`)
  }
}

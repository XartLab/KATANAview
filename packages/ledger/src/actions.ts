// SPDX-License-Identifier: AGPL-3.0-only
import { dedupeIndexKey, type LedgerData } from './data.ts'
import { isMessage, joinMessages } from './message.ts'
import { isMultiple, normalize, parseDec } from './num.ts'
import {
  ACCOUNT_SOURCES,
  FEE_KINDS,
  INSTRUMENT_KINDS,
  INTENT_BYS,
  INTENT_VERDICTS,
  MARGIN_MODES,
  RECONCILE_DIFF_KINDS,
  RECONCILE_GAP_KINDS,
  RECONCILE_LAYERS,
  RECONCILE_STATUSES,
  SNAPSHOT_REASONS,
  SNAPSHOT_SOURCES,
  TERMINAL_ORDER_STATES,
  TAG_GROUPS,
  TRIGGER_PX_TYPES,
  type Account,
  type AccountSnapshot,
  type AccountSource,
  type BitSnapshot,
  type Arrival,
  type Batch,
  type CashflowKind,
  type Cashflow,
  type Changes,
  type CostMethod,
  type Fee,
  type TradePricing,
  type FeeKind,
  type LiquidationMark,
  type FileMeta,
  type InstrumentKind,
  type InstrumentSpec,
  type Intent,
  type Message,
  type IntentBy,
  type IntentPlan,
  type IntentRequest,
  type IntentVerdict,
  type Order,
  type OrderEvent,
  type OrderState,
  type TriggerPxType,
  type OrderType,
  type Origin,
  type PositionMode,
  type Playbook,
  type PositionSide,
  type MarginMode,
  type MarginSetting,
  type VenueBalance,
  type VenueBalances,
  type VenueMeta,
  type VenuePosition,
  type VenuePositionRisk,
  type ReconcileDiff,
  type ReconcileGap,
  type ReconcileLayer,
  type ReconcileRun,
  type ReconcileStatus,
  type PaperFeeTable,
  type PaperMeta,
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
import { at } from './at.ts'
import type { ExitMark } from './legs.ts'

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
  /** 成交价的来历（模拟盘写，#3044）。 */
  pricing?: TradePricing | null
}

export type OrderInput = {
  instrument: string
  side: Side
  type: OrderType
  tif?: string | null
  qty: string
  price?: string | null
  stopPrice?: string | null
  /** 止盈止损腿的触发价看哪种价；不给是最新价（不落字段）。 */
  triggerPxType?: TriggerPxType | null
  /** 只减仓；true 才落字段。 */
  reduceOnly?: boolean
  marginDeferred?: true
  /** 见 Order.exit。 */
  exit?: ExitMark
  /** 见 Order.liquidation。 */
  liquidation?: LiquidationMark
  /** 见 Order.freed；空的不落字段。 */
  freed?: { id: string; gone?: true }[]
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
  /** 父单的台账委托号（括号单的出场单、算法单的子单，#1992）；要在同一个账户里、已经存在或在同一批里排在前面。 */
  parentId?: string | null
}

/** 委托的改动（只由适配器写：挂单的状态是场所的状态）。已结束的委托不能再改。 */
export type OrderPatch = {
  state?: OrderState
  filledQty?: string
  avgPrice?: string | null
  qty?: string
  price?: string | null
  stopPrice?: string | null
  /** 改触发价看哪种价；null 回到最新价。 */
  triggerPxType?: TriggerPxType | null
  endedAt?: number | null
  /** 见 Order.activeFrom。 */
  activeFrom?: number
  /** 见 Order.queue。 */
  queue?: number
  /** 见 Order.triggered。 */
  triggered?: true
  /** 见 Order.crossing；null 是改了价、要重新定。 */
  crossing?: boolean | null
  comment?: string
  /** 挂上父单（括号单的出场单、算法单的子单，#1992）：下单时子单先于父单的编号落台账，之后补上；只写一次。 */
  parentId?: string
  /** 回放场所用它记括号单、保护单的归属（'bracket:<入场单号>'、'oco:<组首单号>'），恢复会话时据此接回。 */
  exchangeOrderId?: string | null
  /** 场所把这张单顺延了一次（#3044）：写原因，过程里记一步 deferred；不改别的字段。 */
  deferred?: string
  /** 见 Order.cancelFailed。 */
  cancelFailed?: string
  /** 见 Order.freed；空的是处理完了。 */
  freed?: { id: string; gone?: true }[]
  /** 见 Order.lostStop。 */
  lostStop?: string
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
  dustBelow?: string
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
  /** 被拒或被拦时网关给的原话（#1992）。 */
  reason?: Message | null
  request: IntentRequest
  arrival?: Arrival | null
  plan?: IntentPlan | null
}

/** 意图事后只能补结局和证据：批准、过期、核实后的 verdict（下单同步失败时由放行改成被拒，连原话 reason 一起补），批准人，补记的到达价和计划。谁决定、请求原样、时刻不能改。 */
export type IntentPatch = Partial<
  Pick<
    Intent,
    'verdict' | 'rulesHit' | 'reason' | 'approvedBy' | 'approvedAt' | 'arrival' | 'plan' | 'strategyVersionId'
  >
>

export type StrategyVersionInput = {
  strategyId: string
  engine: string
  fingerprint: string
  params?: Record<string, string>
  parentId?: string | null
  firstSeenAt: number
}

/** 代码和参数共同决定版本身份，登记后冻结；只可更正引擎显示名。 */
export type StrategyVersionPatch = Partial<Pick<StrategyVersion, 'engine'>>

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
  gaps?: ReconcileGap[]
  added?: number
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
      /** 模拟盘账户的设置（只由适配器给）。 */
      paper?: PaperMeta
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
        replay?: Partial<Pick<ReplayMeta, 'lastTime' | 'matchedTo' | 'endedAt'>>
        /** 记（或改）一个品种的保证金模式与杠杆（只由适配器改，决策记录 0026）；一次一个品种，整条替换。 */
        margin?: MarginSetting
        /** 交易所账户的通道状态与对账结果（只由适配器改，只在模拟、实盘账户上；整条替换）。 */
        venue?: VenueMeta
        /** 模拟盘的费率与滑点（只由适配器改，只在模拟盘账户上；#3044）：给了的项替换，只影响之后的成交。 */
        paper?: Partial<
          Pick<PaperMeta, 'commissionRate' | 'commissionMin' | 'stampRate' | 'transferRate' | 'slippageBps'>
        > & {
          /** 整张替换；null 是去掉分档，回到单一的 commissionRate。 */
          fees?: PaperFeeTable | null
        }
      }
    }
  | { type: 'account.delete'; account: string; withRecords?: boolean }
  /** 模拟盘重置（只由适配器做，只在模拟盘账户上）：成交、委托、资金流水清掉，账户设置里的重置次数加一；重新入初始资金由网关紧跟着记（同一个事务）。 */
  | { type: 'account.reset'; account: string }
  | { type: 'instrument.upsert'; spec: InstrumentInput }
  | { type: 'trade.add'; account: string; trades: TradeInput[]; platformCover?: string }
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
export type LedgerResult = ({ ok: true; message?: Message; id?: string } | { ok: false; message: Message }) & {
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

/** 「第 3 笔：qty 要大于 0」这种：哪一笔（哪一条）加原因。 */
const within = (where: Message, reason: Message): Message => {
  return /*i18n*/ { id: 'ledger.parse.within', message: '{where}：{reason}', values: { where, reason } }
}
/** 待确认的批次（Agent 补录）在结果文字前加一句「待确认：」。 */
const pendingPrefix = (pending: boolean): Message | '' => {
  return pending ? /*i18n*/ { id: 'ledger.batch.pendingPrefix', message: '待确认：' } : ''
}

const fail = (message: Message): { changes: Changes; result: LedgerResult } => ({
  changes: {},
  result: { ok: false, message },
})
const done = (changes: Changes, result: Partial<LedgerResult> = {}): { changes: Changes; result: LedgerResult } => ({
  changes,
  result: { ok: true, ...result } as LedgerResult,
})

/** BIT 只有只读快照。入口与存档共用校验，保留缺失值，只挑公开字段，不把上游请求或凭据带进账户。 */
export function bitSnapshotFrom(value: unknown): BitSnapshot | null {
  const time = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
  const rows = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= MAX_ROWS
  const optional = (v: unknown) => v === undefined || v === null || normalize(v) !== null
  if (!isRecord(value) || !time(value.at) || !rows(value.positions) || !rows(value.orders)) return null
  const cash = normalize(value.cash)
  if (cash === null || (value.available !== null && normalize(value.available) === null) || !optional(value.equityUsd))
    return null
  const result: BitSnapshot = {
    at: value.at,
    cash,
    available: normalize(value.available),
    ...(value.equityUsd !== undefined ? { equityUsd: normalize(value.equityUsd) } : {}),
    positions: [],
    orders: [],
  }
  for (const item of value.positions) {
    if (!isRecord(item)) return null
    const symbol = text(item.symbol, MAX_ID)
    const qty = normalize(item.qty)
    if (!symbol || qty === null || !optional(item.available) || !optional(item.avgPrice)) return null
    result.positions.push({
      symbol,
      qty,
      ...(item.available !== undefined ? { available: normalize(item.available) } : {}),
      ...(item.avgPrice !== undefined ? { avgPrice: normalize(item.avgPrice) } : {}),
    })
  }
  for (const item of value.orders) {
    if (!isRecord(item)) return null
    const id = text(item.id, MAX_ID)
    const symbol = text(item.symbol, MAX_ID)
    const { side, state, type, createdAt, updatedAt } = item
    const qty = parseDec(item.qty)
    const filled = parseDec(item.filledQty)
    if (!id || !symbol || (side !== 'buy' && side !== 'sell') || !qty?.gt(0) || !filled?.gte(0) || filled.gt(qty))
      return null
    if (
      state !== 'working' &&
      state !== 'partial' &&
      state !== 'pending' &&
      state !== 'unknown' &&
      state !== 'filled' &&
      state !== 'canceled' &&
      state !== 'rejected' &&
      state !== 'expired'
    )
      return null
    if (type !== null && type !== 'market' && type !== 'limit' && type !== 'stop' && type !== 'stop_limit') return null
    if ((createdAt != null && !time(createdAt)) || (updatedAt != null && !time(updatedAt))) return null
    if (item.price === undefined || item.avgPrice === undefined || !optional(item.price) || !optional(item.avgPrice))
      return null
    result.orders.push({
      id,
      symbol,
      side,
      state,
      type,
      qty: qty.toFixed(),
      filledQty: filled.toFixed(),
      price: normalize(item.price),
      avgPrice: normalize(item.avgPrice),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    })
  }
  if (value.fills !== undefined) {
    if (!rows(value.fills)) return null
    result.fills = []
    for (const item of value.fills) {
      if (!isRecord(item)) return null
      const id = text(item.id, MAX_ID)
      const symbol = text(item.symbol, MAX_ID)
      const orderId = text(item.orderId, MAX_ID)
      const qty = parseDec(item.qty)
      const price = parseDec(item.price)
      const side = item.side
      if (
        !id ||
        !symbol ||
        (!orderId && item.orderId !== null) ||
        (side !== 'buy' && side !== 'sell') ||
        !qty?.gt(0) ||
        !price?.gt(0) ||
        !time(item.time) ||
        !optional(item.fee)
      )
        return null
      result.fills.push({
        id,
        symbol,
        orderId,
        qty: qty.toFixed(),
        price: price.toFixed(),
        side,
        time: item.time,
        ...(item.fee !== undefined ? { fee: normalize(item.fee) } : {}),
      })
    }
  }
  return result
}

function venueMetaFrom(value: unknown): VenueMeta | Message {
  const bad: Message = /*i18n*/ {
    id: 'ledger.venue.bad',
    message: 'venue 要有 link、linkAt、baselined、hedge、mismatch',
  }
  if (!isRecord(value)) return bad
  if (value.link !== 'connected' && value.link !== 'disconnected') return bad
  if (typeof value.linkAt !== 'number' || !Number.isSafeInteger(value.linkAt) || value.linkAt < 0) return bad
  if (
    typeof value.baselined !== 'boolean' ||
    typeof value.hedge !== 'boolean' ||
    !Array.isArray(value.mismatch) ||
    value.mismatch.length > MAX_ROWS
  )
    return bad
  const mismatch: VenueMeta['mismatch'] = []
  for (const entry of value.mismatch) {
    if (!isRecord(entry)) return bad
    const instrument = text(entry.instrument, MAX_ID)
    const ours = normalize(entry.ours)
    const theirs = normalize(entry.theirs)
    if (!instrument || ours === null || theirs === null) return bad
    mismatch.push({ instrument, ours, theirs })
  }
  const balances = value.balances === undefined || value.balances === null ? null : venueBalancesFrom(value.balances)
  if (balances !== null && isMessage(balances)) return balances
  const positions = value.positions === undefined ? null : venuePositionsFrom(value.positions)
  if (value.positions !== undefined && !positions) return bad
  const bit = value.bit === undefined ? null : bitSnapshotFrom(value.bit)
  if (value.bit !== undefined && !bit) return bad
  return {
    link: value.link,
    linkAt: value.linkAt,
    baselined: value.baselined,
    hedge: value.hedge,
    mismatch,
    ...(balances ? { balances } : {}),
    ...(positions ? { positions } : {}),
    ...(bit ? { bit } : {}),
    ...(typeof value.level === 'string' && value.level !== '' && value.level.length <= 16
      ? { level: value.level }
      : {}),
    ...(isTime(value.checkedTo) ? { checkedTo: value.checkedTo } : {}),
    ...(value.baseAt === 0 || isTime(value.baseAt) ? { baseAt: value.baseAt } : {}),
    ...(isTime(value.managedFrom) ? { managedFrom: value.managedFrom } : {}),
  }
}

/** 交易所给的强平与保证金读数；形状不对是 null。 */
function venueRiskFrom(value: unknown): VenuePositionRisk | null {
  if (!isRecord(value)) return null
  const out = {} as VenuePositionRisk
  for (const key of ['liquidationPrice', 'marginRatio', 'margin', 'leverage'] as const) {
    const raw = value[key]
    const number = typeof raw === 'string' ? normalize(raw) : null
    if (number === null && raw !== null) return null
    out[key] = number
  }
  for (const key of ['mark', 'distancePercent', 'distanceGap'] as const) {
    const raw = value[key]
    if (raw === undefined) continue
    const number = typeof raw === 'string' ? normalize(raw) : null
    if (number === null && raw !== null) return null
    out[key] = number
  }
  const level = (['none', 'warn', 'danger', 'reached'] as const).find((item) => item === value.level)
  if (value.level !== undefined && level === undefined) return null
  if (level !== undefined) out.level = level
  return out
}

/** 交易所报的合约仓位；形状不对是 null。 */
function venuePositionsFrom(value: unknown): VenuePosition[] | null {
  if (!Array.isArray(value) || value.length > MAX_ROWS) return null
  const rows: VenuePosition[] = []
  for (const entry of value) {
    if (!isRecord(entry)) return null
    const instrument = text(entry.instrument, MAX_ID)
    const qty = normalize(entry.qty)
    const avgPrice = entry.avgPrice === null ? null : normalize(entry.avgPrice)
    const { mode, leg } = entry
    if (!instrument || qty === null || (avgPrice === null && entry.avgPrice !== null)) return null
    if ((mode !== 'cross' && mode !== 'isolated') || (leg !== 'net' && leg !== 'long' && leg !== 'short')) return null
    const risk = entry.risk === undefined ? undefined : venueRiskFrom(entry.risk)
    if (risk === null) return null
    rows.push({ instrument, mode, leg, qty, avgPrice, ...(risk ? { risk } : {}) })
  }
  return rows
}

/** 交易所余额快照：形状不对返回原因。币种数有上限（一个账户不会有几百个币种）。 */
function venueBalancesFrom(value: unknown): VenueBalances | Message {
  const bad: Message = /*i18n*/ {
    id: 'ledger.venue.badBalances',
    message: 'venue.balances 要有 at、equityUsd、items（币种、权益、可用、冻结、折美元权益）',
  }
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > MAX_MARGIN_SETTINGS) return bad
  if (typeof value.at !== 'number' || !Number.isSafeInteger(value.at) || value.at < 0) return bad
  const equityUsd = value.equityUsd === null ? null : normalize(value.equityUsd)
  if (value.equityUsd !== null && equityUsd === null) return bad
  const items: VenueBalance[] = []
  for (const entry of value.items) {
    if (!isRecord(entry)) return bad
    const ccy = text(entry.ccy, MAX_ID)
    const equity = normalize(entry.equity)
    const available = normalize(entry.available)
    const frozen = normalize(entry.frozen)
    const usd = normalize(entry.equityUsd)
    const cash = entry.cash === undefined ? undefined : normalize(entry.cash)
    if (!ccy || equity === null || available === null || frozen === null || usd === null || cash === null) return bad
    items.push({ ccy, equity, ...(cash === undefined ? {} : { cash }), available, frozen, equityUsd: usd })
  }
  return { at: value.at, equityUsd, items }
}

function marginSettingFrom(value: unknown): MarginSetting | Message {
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.margin.notObject', message: 'margin 要是对象' }
  const instrument = text(value.instrument, MAX_ID)
  if (!instrument) return /*i18n*/ { id: 'ledger.margin.noInstrument', message: 'margin.instrument 要有品种' }
  if (!MARGIN_MODES.includes(value.mode as MarginMode))
    return /*i18n*/ {
      id: 'ledger.margin.badMode',
      message: 'margin.mode 是 {list}',
      values: { list: MARGIN_MODES.join(', ') },
    }
  const leverage = value.leverage
  if (typeof leverage !== 'number' || !Number.isInteger(leverage) || leverage < 1 || leverage > MAX_LEVERAGE)
    return /*i18n*/ {
      id: 'ledger.margin.badLeverage',
      message: 'margin.leverage 是 1 到 {MAX_LEVERAGE} 的整数',
      values: { MAX_LEVERAGE },
    }
  return { instrument, mode: value.mode as MarginMode, leverage }
}

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** 回放账户的回放交易设置：形状不对返回原因。 */
function replayMetaFrom(value: unknown): ReplayMeta | Message {
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.replay.notObject', message: 'replay 要是对象' }
  const instrument = text(value.instrument, MAX_ID)
  const rate = typeof value.commissionRate === 'string' ? normalize(value.commissionRate) : null
  const perUnit = typeof value.commissionPerUnit === 'string' ? normalize(value.commissionPerUnit) : null
  const cash = value.cash === null ? null : typeof value.cash === 'string' ? normalize(value.cash) : undefined
  if (!instrument || rate === null || perUnit === null || cash === undefined)
    return /*i18n*/ { id: 'ledger.replay.badSetup', message: 'replay 的品种、佣金、初始资金不合法' }
  if (!isTime(value.start) || !isTime(value.lastTime))
    return /*i18n*/ { id: 'ledger.replay.badTimes', message: 'replay 的起点、最后一刻要是时间' }
  if (value.endedAt !== null && !isTime(value.endedAt))
    return /*i18n*/ { id: 'ledger.replay.badEndedAt', message: 'replay.endedAt 要是时间或 null' }
  if (value.matchedTo !== undefined && !(isRecord(value.matchedTo) && Object.values(value.matchedTo).every(isTime)))
    return /*i18n*/ { id: 'ledger.replay.badMatchedTo', message: 'replay.matchedTo 要是品种到时间的表' }
  const slippage = value.slippageTicks
  if (typeof slippage !== 'number' || !Number.isInteger(slippage) || slippage < 0 || slippage > 100)
    return /*i18n*/ { id: 'ledger.replay.badSlippage', message: 'replay.slippageTicks 是 0 到 100 的整数' }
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
    ...(value.matchedTo === undefined ? {} : { matchedTo: { ...(value.matchedTo as Record<string, number>) } }),
    endedAt: value.endedAt === null ? null : (value.endedAt as number),
  }
}

/** 四档佣金率；形状不对、是负数返回 null。 */
function paperFeesFrom(value: unknown): PaperFeeTable | null {
  if (!isRecord(value)) return null
  const pair = (input: unknown) => {
    if (!isRecord(input)) return null
    const [maker, taker] = [input.maker, input.taker].map((x) => (typeof x === 'string' ? normalize(x) : null))
    return maker && taker && Number(maker) >= 0 && Number(taker) >= 0 ? { maker, taker } : null
  }
  const spot = pair(value.spot)
  const perp = pair(value.perp)
  return spot && perp ? { spot, perp } : null
}

/** 模拟盘账户的设置：形状不对返回原因。 */
function paperMetaFrom(value: unknown): PaperMeta | Message {
  const bad = /*i18n*/ { id: 'ledger.paper.badSetup', message: 'paper 的市场、初始资金、费率不合法' }
  if (!isRecord(value) || (value.market !== 'ashare' && value.market !== 'crypto')) return bad
  const dec = (input: unknown) => (typeof input === 'string' ? normalize(input) : null)
  const initialCash = dec(value.initialCash)
  const commissionRate = dec(value.commissionRate)
  const commissionMin = dec(value.commissionMin)
  const stampRate = dec(value.stampRate)
  const transferRate = dec(value.transferRate)
  const slippageBps = value.slippageBps === undefined ? undefined : dec(value.slippageBps)
  if (slippageBps === null || (slippageBps !== undefined && Number(slippageBps) < 0)) return bad
  if (
    initialCash === null ||
    commissionRate === null ||
    commissionMin === null ||
    stampRate === null ||
    transferRate === null
  )
    return bad
  if (!(Number(initialCash) > 0) || [commissionRate, commissionMin, stampRate, transferRate].some((x) => Number(x) < 0))
    return bad
  const fees = value.fees === undefined || value.fees === null ? undefined : paperFeesFrom(value.fees)
  if (fees === null) return bad
  const resets = value.resets === undefined ? 0 : value.resets
  if (typeof resets !== 'number' || !Number.isInteger(resets) || resets < 0) return bad
  const lastResetAt = value.lastResetAt === undefined || value.lastResetAt === null ? null : value.lastResetAt
  if (lastResetAt !== null && !isTime(lastResetAt)) return bad
  return {
    market: value.market,
    initialCash,
    commissionRate,
    commissionMin,
    stampRate,
    transferRate,
    ...(slippageBps !== undefined ? { slippageBps } : {}),
    ...(fees ? { fees } : {}),
    resets,
    lastResetAt,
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

function writeDenied(account: Account, origin: Origin): Message | null {
  if (account.archivedAt !== null)
    return /*i18n*/ { id: 'ledger.account.archived', message: '账户「{name}」已归档', values: { name: account.name } }
  if (canWrite(account.source, origin)) return null
  return account.source === 'manual' || account.source === 'import'
    ? /*i18n*/ {
        id: 'ledger.account.sourceRejectsWrite',
        message: '账户「{name}」（{source}）不接受这个来源的写入',
        values: { name: account.name, source: account.source },
      }
    : /*i18n*/ {
        id: 'ledger.account.adapterOnly',
        message: '账户「{name}」（{source}）的记录只由适配器写入，不能手工改',
        values: { name: account.name, source: account.source },
      }
}

// ---- 成交的校验与去重 ----

function parseFees(value: unknown, where: Message): Fee[] | Message {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 8)
    return /*i18n*/ {
      id: 'ledger.trade.feesNotArray',
      message: '{where}：fees 要是不超过 8 项的数组',
      values: { where },
    }
  const out: Fee[] = []
  for (const entry of value) {
    if (!isRecord(entry))
      return /*i18n*/ {
        id: 'ledger.trade.feeShape',
        message: '{where}：fees 的每一项要有 kind、amount、currency',
        values: { where },
      }
    const amount = normalize(entry.amount)
    const currency = text(entry.currency, 16)
    const kind = (entry.kind ?? 'commission') as FeeKind
    if (amount === null || !currency || !FEE_KINDS.includes(kind))
      return /*i18n*/ {
        id: 'ledger.trade.feeInvalid',
        message: '{where}：手续费不合法（amount 是十进制字符串，currency 非空）',
        values: { where },
      }
    out.push({ kind, amount, currency })
  }
  return out
}

type ParsedTrade = Omit<Trade, 'id' | 'batchId' | 'origin' | 'seq' | 'rev' | 'deletedAt' | 'dedupeKey' | 'accountId'>

function parseTrade(
  input: unknown,
  where: Message,
  account: Account,
  data: LedgerData,
  now: number,
  extraSpecs: ReadonlyMap<string, InstrumentSpec>,
): ParsedTrade | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument)
    return /*i18n*/ { id: 'ledger.trade.noInstrument', message: '{where}：缺 instrument', values: { where } }
  const spec = data.instruments.get(instrument) ?? extraSpecs.get(instrument)
  if (!spec)
    return /*i18n*/ {
      id: 'ledger.trade.unknownSpec',
      message: '{where}：台账里没有品种 {instrument} 的规格，先 instrument.upsert',
      values: { where, instrument },
    }
  if (input.side !== 'buy' && input.side !== 'sell')
    return /*i18n*/ { id: 'ledger.parse.badSide', message: '{where}：side 是 buy 或 sell', values: { where } }
  const qty = normalize(input.qty)
  const price = normalize(input.price)
  if (qty === null || !parseDec(qty)?.gt(0))
    return /*i18n*/ { id: 'ledger.trade.badQty', message: '{where}：qty 要是大于 0 的十进制字符串', values: { where } }
  if (price === null || !parseDec(price)?.gt(0))
    return /*i18n*/ {
      id: 'ledger.trade.badPrice',
      message: '{where}：price 要是大于 0 的十进制字符串',
      values: { where },
    }
  if (!isMultiple(parseDec(qty)!, parseDec(spec.qtyStep)!))
    return /*i18n*/ {
      id: 'ledger.trade.qtyStep',
      message: '{where}：qty {qty} 不是数量步长 {qtyStep} 的整数倍',
      values: { where, qty, qtyStep: spec.qtyStep },
    }
  if (!isMultiple(parseDec(price)!, parseDec(spec.tickSize)!))
    return /*i18n*/ {
      id: 'ledger.trade.tickSize',
      message: '{where}：price {price} 不是最小价位 {tickSize} 的整数倍',
      values: { where, price, tickSize: spec.tickSize },
    }
  if (typeof input.time !== 'number' || !Number.isSafeInteger(input.time) || input.time <= 0)
    return /*i18n*/ { id: 'ledger.trade.badTime', message: '{where}：time 是 UTC 毫秒时间戳', values: { where } }
  if (input.time > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.trade.futureTime', message: '{where}：成交时间在未来', values: { where } }
  const fees = parseFees(input.fees, where)
  if (isMessage(fees)) return fees
  const positionSide = (input.positionSide ?? null) as PositionSide | null
  if (positionSide !== null && !['long', 'short', 'both'].includes(positionSide))
    return /*i18n*/ { id: 'ledger.trade.badPositionSide', message: '{where}：positionSide 不合法', values: { where } }
  if (account.positionMode === 'hedge' && positionSide !== 'long' && positionSide !== 'short')
    return /*i18n*/ {
      id: 'ledger.trade.hedgeNeedsSide',
      message: '{where}：对冲账户的成交要写 positionSide（long 或 short）',
      values: { where },
    }
  const liquidity = (input.liquidity ?? null) as 'maker' | 'taker' | null
  if (liquidity !== null && liquidity !== 'maker' && liquidity !== 'taker')
    return /*i18n*/ { id: 'ledger.trade.badLiquidity', message: '{where}：liquidity 不合法', values: { where } }
  const effectHint = (input.effectHint ?? null) as 'open' | 'close' | null
  if (effectHint !== null && effectHint !== 'open' && effectHint !== 'close')
    return /*i18n*/ { id: 'ledger.trade.badEffectHint', message: '{where}：effectHint 不合法', values: { where } }
  const kind = input.kind ?? 'fill'
  if (kind !== 'fill' && kind !== 'opening')
    return /*i18n*/ { id: 'ledger.trade.badKind', message: '{where}：kind 是 fill 或 opening', values: { where } }
  const execId = optText(input.execId, MAX_ID)
  const orderId = optText(input.orderId, MAX_ID)
  const note = optText(input.note, MAX_NOTE)
  const playbookId = optText(input.playbookId, MAX_ID)
  const pricing = pricingFrom(input.pricing)
  if (pricing === undefined)
    return /*i18n*/ {
      id: 'ledger.trade.badPricing',
      message:
        '{where}：pricing 要有 basis（open_auction、close_auction、last、limit、liquidation）、raw（大于 0）与 slippageBps（不小于 0）',
      values: { where },
    }
  if (execId === undefined || orderId === undefined || note === undefined || playbookId === undefined)
    return /*i18n*/ {
      id: 'ledger.trade.badTextFields',
      message: '{where}：execId、orderId、note、playbookId 是不超长的字符串',
      values: { where },
    }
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
    ...(pricing ? { pricing } : {}),
  }
}

const PRICING_BASES: readonly TradePricing['basis'][] = [
  'open_auction',
  'close_auction',
  'last',
  'limit',
  'liquidation',
]

/** 成交价的来历（#3044）：不给是 null；给了三项都要对。 */
function pricingFrom(value: unknown): TradePricing | null | undefined {
  if (value === undefined || value === null) return null
  if (!isRecord(value) || !PRICING_BASES.includes(value.basis as TradePricing['basis'])) return undefined
  const raw = typeof value.raw === 'string' ? normalize(value.raw) : null
  const bps = typeof value.slippageBps === 'string' ? normalize(value.slippageBps) : null
  if (raw === null || bps === null || !parseDec(raw)!.gt(0) || parseDec(bps)!.lt(0)) return undefined
  return { basis: value.basis as TradePricing['basis'], raw, slippageBps: bps }
}

/** 有交易所成交号用成交号；没有就用字段拼的键，加上「文件里第几条完全相同的」，这样同一份文件再导入能一条条对上，文件里确实重复的两笔仍是两笔。 */
function dedupeKeyOf(trade: ParsedTrade, ordinal: number): string {
  if (trade.execId) return `exec:${trade.instrument}:${trade.execId}`
  return `h:${trade.instrument}|${trade.time}|${trade.side}|${trade.price}|${trade.qty}|${trade.orderId ?? ''}|${ordinal}`
}

const sameFact = (a: Trade, b: ParsedTrade) =>
  a.price === b.price && a.qty === b.qty && a.side === b.side && a.time === b.time

function specFrom(input: unknown, existing: InstrumentSpec | undefined, where: Message): InstrumentSpec | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.instrument.notObject', message: '{where}：规格不是对象', values: { where } }
  const ref = text(input.ref, MAX_ID)
  const base = text(input.base, 16)
  const quote = text(input.quote, 16)
  if (!ref || !base || !quote)
    return /*i18n*/ {
      id: 'ledger.instrument.missingFields',
      message: '{where}：规格要有 ref、base、quote',
      values: { where },
    }
  if (!INSTRUMENT_KINDS.includes(input.kind as InstrumentKind))
    return /*i18n*/ {
      id: 'ledger.instrument.badKind',
      message: '{where}：kind 是 {list}',
      values: { where, list: INSTRUMENT_KINDS.join(', ') },
    }
  const kind = input.kind as InstrumentKind
  const tickSize = normalize(input.tickSize ?? '0')
  const contractSize = normalize(input.contractSize ?? '1')
  const qtyStep = normalize(input.qtyStep ?? '0')
  const dustBelow = input.dustBelow === undefined ? undefined : normalize(input.dustBelow)
  if (tickSize === null || parseDec(tickSize)!.lt(0))
    return /*i18n*/ {
      id: 'ledger.instrument.badTickSize',
      message: '{where}：tickSize 是不小于 0 的十进制字符串（0 是不知道）',
      values: { where },
    }
  if (contractSize === null || !parseDec(contractSize)!.gt(0))
    return /*i18n*/ {
      id: 'ledger.instrument.badContractSize',
      message: '{where}：contractSize 要大于 0',
      values: { where },
    }
  if (qtyStep === null || parseDec(qtyStep)!.lt(0))
    return /*i18n*/ {
      id: 'ledger.instrument.badQtyStep',
      message: '{where}：qtyStep 是不小于 0 的十进制字符串（0 是不校验）',
      values: { where },
    }
  if (dustBelow === null || (dustBelow !== undefined && parseDec(dustBelow)!.lt(0)))
    return /*i18n*/ {
      id: 'ledger.instrument.badDustBelow',
      message: '{where}：dustBelow 是不小于 0 的十进制字符串',
      values: { where },
    }
  const allowShort = typeof input.allowShort === 'boolean' ? input.allowShort : kind !== 'spot' && kind !== 'stock'
  return {
    ref,
    kind,
    base,
    quote,
    tickSize,
    contractSize,
    qtyStep,
    ...(dustBelow === undefined ? {} : { dustBelow }),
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
    platformCover?: string
    file?: FileMeta
    instruments?: InstrumentInput[]
  },
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  const account = data.accounts.get(action.account)
  if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (action.type === 'import.commit' && account.source !== 'import')
    return fail(/*i18n*/ { id: 'ledger.import.needsImportAccount', message: '导入只能进「导入」来源的账户' })
  if (!Array.isArray(action.trades) || action.trades.length === 0)
    return fail(/*i18n*/ { id: 'ledger.import.noTrades', message: '没有成交' })
  if (action.trades.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.import.tooManyTrades', message: '一次最多 {MAX_ROWS} 笔', values: { MAX_ROWS } })

  const extraSpecs = new Map<string, InstrumentSpec>()
  const newSpecs: InstrumentSpec[] = []
  for (const input of action.instruments ?? []) {
    const ref = isRecord(input) ? text(input.ref, MAX_ID) : null
    if (ref && data.instruments.has(ref)) continue
    const spec = specFrom(
      input,
      undefined,
      /*i18n*/ { id: 'ledger.where.instrument', message: '品种 {ref}', values: { ref: ref ?? '?' } },
    )
    if (isMessage(spec)) return fail(spec)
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
  const errors: Message[] = []
  for (let index = 0; index < action.trades.length; index += 1) {
    const parsed = parseTrade(
      action.trades[index],
      /*i18n*/ { id: 'ledger.where.tradeNo', message: '第 {n} 笔', values: { n: index + 1 } },
      account,
      data,
      ctx.now,
      extraSpecs,
    )
    if (isMessage(parsed)) {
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
  if (errors.length)
    return fail(
      /*i18n*/ {
        id: 'ledger.import.batchRejected',
        message: '{list}{more}（整批没有写入）',
        values: { list: joinMessages(errors), more: errors.length === 3 ? '……' : '' },
      },
    )
  if (trades.length === 0) {
    return done(
      {},
      {
        skipped,
        conflicts,
        added: 0,
        message: conflicts
          ? /*i18n*/ {
              id: 'ledger.import.allConflict',
              message: '{conflicts} 笔与已有记录冲突（同一成交号但价格或数量不同），没有写入',
              values: { conflicts },
            }
          : /*i18n*/ { id: 'ledger.import.allDuplicate', message: '全部是重复的，没有新增' },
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
  // 只有最后一笔本机全仓成交能带补款。去重和落盘共用成交批次。
  const changes: Changes = { instruments: newSpecs, trades, batches: [batchRecord] }
  if (action.platformCover !== undefined) {
    const amount = normalize(action.platformCover)
    if (
      ctx.origin !== 'adapter:replay' ||
      (account.source !== 'paper' && account.source !== 'replay') ||
      trades.length !== 1 ||
      !amount ||
      !parseDec(amount)!.gt(0)
    )
      return fail(
        /*i18n*/ { id: 'ledger.fail.invalidCover', message: '平台补款只随一笔模拟盘或回放成交写入，金额必须大于 0' },
      )
    const { time, instrument } = at(trades, 0)
    const id = `c-${ctx.newId()}`
    batchRecord.ids.cashflows.push(id)
    changes.cashflows = [
      {
        id,
        time,
        instrument,
        accountId: account.id,
        batchId: batch,
        origin: ctx.origin,
        rev: 0,
        deletedAt: null,
        kind: 'platform_cover',
        currency: account.currency,
        amount,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
        note: '穿仓由平台承担',
      },
    ]
  }
  const pending = batchRecord.state === 'pending'
  return done(changes, {
    batchId: batch,
    added: trades.length,
    skipped,
    conflicts,
    message: /*i18n*/ {
      id: 'ledger.import.added',
      message: '{pending}新增 {added} 笔{skipped}{conflicts}',
      values: {
        pending: pendingPrefix(pending),
        added: trades.length,
        skipped: skipped
          ? /*i18n*/ {
              id: 'ledger.import.skippedDuplicates',
              message: '，跳过重复 {skipped} 笔',
              values: { skipped },
            }
          : '',
        conflicts: conflicts
          ? /*i18n*/ {
              id: 'ledger.import.conflictsNotWritten',
              message: '，{conflicts} 笔冲突未写入',
              values: { conflicts },
            }
          : '',
      },
    },
  })
}

/** 不是出场单的标记是 undefined。 */
function exitOf(value: unknown): ExitMark | undefined {
  const mark = value as ExitMark | null
  return (mark?.leg === 'takeProfit' || mark?.leg === 'stopLoss') && typeof mark.protection === 'boolean'
    ? { leg: mark.leg, protection: mark.protection }
    : undefined
}

/** 不是强平单的标记是 undefined。 */
function liquidationOf(value: unknown): LiquidationMark | undefined {
  if (!isRecord(value) || (value.source !== 'mark' && value.source !== 'last')) return undefined
  const mark = normalize(value.mark)
  const shortfall = value.shortfall === undefined ? null : (normalize(value.shortfall) ?? undefined)
  if (mark === null || shortfall === undefined) return undefined
  return {
    mark,
    source: value.source,
    ...(value.partial === true ? { partial: true as const } : {}),
    ...(value.gap === true ? { gap: true as const } : {}),
    ...(shortfall === null ? {} : { shortfall }),
  }
}

/** 不是委托号的列表就是 null。 */
function freedOf(value: unknown): NonNullable<Order['freed']> | null {
  if (!Array.isArray(value)) return null
  const items = (value as ({ id?: unknown; gone?: unknown } | null)[]).map((item) => {
    const id = text(item?.id, MAX_ID)
    return id === null ? null : { id, ...(item?.gone === true ? { gone: true as const } : {}) }
  })
  return items.every((item) => item !== null) ? items : null
}

function parseOrder(
  input: unknown,
  where: Message,
  data: LedgerData,
  ctx: ActionContext,
): Omit<Order, 'id' | 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'> | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument || !data.instruments.has(instrument))
    return /*i18n*/ {
      id: 'ledger.order.unknownSpec',
      message: '{where}：台账里没有这个品种的规格，先 instrument.upsert',
      values: { where },
    }
  if (input.side !== 'buy' && input.side !== 'sell')
    return /*i18n*/ { id: 'ledger.parse.badSide', message: '{where}：side 是 buy 或 sell', values: { where } }
  if (!['market', 'limit', 'stop', 'stop_limit'].includes(input.type as string))
    return /*i18n*/ { id: 'ledger.order.badType', message: '{where}：type 不合法', values: { where } }
  if (!['working', 'partial', 'filled', 'canceled', 'rejected', 'expired'].includes(input.state as string))
    return /*i18n*/ { id: 'ledger.order.badState', message: '{where}：state 不合法', values: { where } }
  const state = input.state as OrderState
  if (!TERMINAL_ORDER_STATES.includes(state) && !isAdapter(ctx.origin))
    return /*i18n*/ {
      id: 'ledger.order.workingByAdapter',
      message: '{where}：挂单（working、partial）只由适配器写，台账只记已经发生的事',
      values: { where },
    }
  const qty = normalize(input.qty)
  if (qty === null || !parseDec(qty)?.gt(0))
    return /*i18n*/ { id: 'ledger.order.badQty', message: '{where}：qty 要大于 0', values: { where } }
  const optional = (value: unknown): string | null | undefined =>
    value === undefined || value === null ? null : (normalize(value) ?? undefined)
  const price = optional(input.price)
  const stopPrice = optional(input.stopPrice)
  const avgPrice = optional(input.avgPrice)
  const filledQty = input.filledQty === undefined ? '0' : normalize(input.filledQty)
  if (price === undefined || stopPrice === undefined || avgPrice === undefined || filledQty === null)
    return /*i18n*/ {
      id: 'ledger.order.badPrices',
      message: '{where}：price、stopPrice、avgPrice、filledQty 是十进制字符串',
      values: { where },
    }
  if (typeof input.createdAt !== 'number' || !Number.isSafeInteger(input.createdAt))
    return /*i18n*/ { id: 'ledger.order.badCreatedAt', message: '{where}：createdAt 是 UTC 毫秒', values: { where } }
  const endedAt = typeof input.endedAt === 'number' ? input.endedAt : null
  const comment = optText(input.comment, MAX_NOTE)
  const tif = optText(input.tif, 16)
  const exchangeOrderId = optText(input.exchangeOrderId, MAX_ID)
  if (comment === undefined || tif === undefined || exchangeOrderId === undefined)
    return /*i18n*/ {
      id: 'ledger.order.badTextFields',
      message: '{where}：comment、tif、exchangeOrderId 要是字符串',
      values: { where },
    }
  const by = input.by === undefined || input.by === null ? null : (input.by as IntentBy)
  if (by !== null && !INTENT_BYS.includes(by))
    return /*i18n*/ {
      id: 'ledger.order.badBy',
      message: '{where}：by 是 {list}',
      values: { where, list: INTENT_BYS.join(', ') },
    }
  const intentId = input.intentId === undefined || input.intentId === null ? null : text(input.intentId, MAX_ID)
  const clientId = input.clientId === undefined || input.clientId === null ? null : text(input.clientId, MAX_ID)
  if (intentId === null && input.intentId !== undefined && input.intentId !== null)
    return /*i18n*/ {
      id: 'ledger.order.badIntentId',
      message: '{where}：intentId 要是不超过 {MAX_ID} 字的字符串',
      values: { where, MAX_ID },
    }
  if (clientId === null && input.clientId !== undefined && input.clientId !== null)
    return /*i18n*/ {
      id: 'ledger.order.badClientId',
      message: '{where}：clientId 要是不超过 {MAX_ID} 字的字符串',
      values: { where, MAX_ID },
    }
  const parentId = input.parentId === undefined || input.parentId === null ? null : text(input.parentId, MAX_ID)
  if (parentId === null && input.parentId !== undefined && input.parentId !== null)
    return /*i18n*/ {
      id: 'ledger.order.badParentId',
      message: '{where}：parentId 要是不超过 {MAX_ID} 字的字符串',
      values: { where, MAX_ID },
    }
  const triggerPxType =
    input.triggerPxType === undefined || input.triggerPxType === null ? null : (input.triggerPxType as TriggerPxType)
  if (triggerPxType !== null && !TRIGGER_PX_TYPES.includes(triggerPxType))
    return /*i18n*/ {
      id: 'ledger.order.badTriggerPxType',
      message: '{where}：triggerPxType 是 {list}',
      values: { where, list: TRIGGER_PX_TYPES.join(', ') },
    }
  if (input.reduceOnly !== undefined && typeof input.reduceOnly !== 'boolean')
    return /*i18n*/ {
      id: 'ledger.order.badReduceOnly',
      message: '{where}：reduceOnly 是 true 或 false',
      values: { where },
    }
  const exit = input.exit === undefined ? null : exitOf(input.exit)
  if (exit === undefined)
    return /*i18n*/ {
      id: 'ledger.order.badExit',
      message: '{where}：exit 要写明是止盈还是止损、是不是保护单',
      values: { where },
    }
  const liquidation = input.liquidation === undefined ? null : liquidationOf(input.liquidation)
  if (liquidation === undefined)
    return /*i18n*/ {
      id: 'ledger.order.badLiquidation',
      message: '{where}：liquidation 要写明触发价和它是标记价还是最新价',
      values: { where },
    }
  const freed = input.freed === undefined ? [] : freedOf(input.freed)
  if (freed === null)
    return /*i18n*/ {
      id: 'ledger.order.badFreed',
      message: '{where}：freed 是委托号的列表',
      values: { where },
    }
  if (intentId !== null && !data.intents.has(intentId))
    return /*i18n*/ {
      id: 'ledger.order.unknownIntent',
      message: '{where}：没有这条意图（{intentId}），先 intent.add',
      values: { where, intentId },
    }
  return {
    ...(by !== null ? { by } : {}),
    ...(intentId !== null ? { intentId } : {}),
    ...(clientId !== null ? { clientId } : {}),
    ...(parentId !== null ? { parentId } : {}),
    ...(triggerPxType !== null && triggerPxType !== 'last' ? { triggerPxType } : {}),
    ...(input.reduceOnly === true ? { reduceOnly: true as const } : {}),
    ...(input.marginDeferred ? { marginDeferred: true as const } : {}),
    ...(exit ? { exit } : {}),
    ...(liquidation ? { liquidation } : {}),
    ...(freed.length > 0 ? { freed } : {}),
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
  'platform_cover',
  'other',
]

function parseCashflow(
  input: unknown,
  where: Message,
  data: LedgerData,
  now: number,
): Omit<Cashflow, 'id' | 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'> | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  if (!CASHFLOW_KINDS.includes(input.kind as CashflowKind))
    return /*i18n*/ {
      id: 'ledger.instrument.badKind',
      message: '{where}：kind 是 {list}',
      values: { where, list: CASHFLOW_KINDS.join(', ') },
    }
  const kind = input.kind as CashflowKind
  const currency = text(input.currency, 16)
  const amount = normalize(input.amount)
  if (!currency || amount === null || parseDec(amount)!.isZero())
    return /*i18n*/ {
      id: 'ledger.cashflow.badAmount',
      message: '{where}：currency 非空，amount 是不为 0 的十进制字符串（进账为正）',
      values: { where },
    }
  if (typeof input.time !== 'number' || !Number.isSafeInteger(input.time) || input.time <= 0)
    return /*i18n*/ { id: 'ledger.cashflow.badTime', message: '{where}：time 是 UTC 毫秒', values: { where } }
  if (input.time > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.cashflow.futureTime', message: '{where}：时间在未来', values: { where } }
  const instrument = input.instrument === undefined || input.instrument === null ? null : text(input.instrument, MAX_ID)
  if (kind === 'funding' && (!instrument || !data.instruments.has(instrument)))
    return /*i18n*/ {
      id: 'ledger.cashflow.fundingNeedsInstrument',
      message: '{where}：资金费要写 instrument（台账里有的品种）',
      values: { where },
    }
  const note = optText(input.note, MAX_NOTE)
  if (note === undefined)
    return /*i18n*/ { id: 'ledger.cashflow.badNote', message: '{where}：note 要是字符串', values: { where } }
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
  if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (!Array.isArray(list) || list.length === 0)
    return fail(/*i18n*/ { id: 'ledger.fail.noRecords', message: '没有记录' })
  if (list.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.cashflow.tooMany', message: '一次最多 {MAX_ROWS} 条', values: { MAX_ROWS } })
  const batch = `b-${ctx.newId()}`
  const records: (Order | Cashflow)[] = []
  for (let index = 0; index < list.length; index += 1) {
    const where = /*i18n*/ { id: 'ledger.where.recordNo', message: '第 {n} 条', values: { n: index + 1 } }
    const base = { accountId, batchId: batch, origin: ctx.origin, rev: 0, deletedAt: null }
    if (kind === 'orders') {
      const parsed = parseOrder(list[index], where, data, ctx)
      if (isMessage(parsed)) return fail(parsed)
      // 适配器写的挂单从「发出」记起（#1992）；补录与导入的已结束的单没有过程可记。
      const events: OrderEvent[] = TERMINAL_ORDER_STATES.includes(parsed.state)
        ? []
        : [{ time: parsed.createdAt, kind: 'sent', note: '' }]
      records.push({ ...parsed, ...(events.length > 0 ? { events } : {}), ...base, id: `o-${ctx.newId()}` })
    } else {
      const parsed = parseCashflow(list[index], where, data, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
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
    ...(records.length === 1 ? { id: at(records, 0).id } : {}),
    added: records.length,
    message: /*i18n*/ {
      id: 'ledger.cashflow.added',
      message: '{pending}新增 {length} 条',
      values: { pending: pendingPrefix(batchRecord.state === 'pending'), length: records.length },
    },
  })
}

function updateOrders(
  data: LedgerData,
  updates: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (!isAdapter(ctx.origin))
    return fail(
      /*i18n*/ { id: 'ledger.order.updateByAdapter', message: '改订单只由适配器做（挂单的状态是场所的状态）' },
    )
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.order.noneToUpdate', message: '没有指定要改的订单' })
  const out: Order[] = []
  const touched = new Map<string, Order>()
  for (const entry of updates as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.patch))
      return fail(/*i18n*/ { id: 'ledger.update.needsIdAndPatch', message: '更新要有 id 与 patch' })
    const order = touched.get(entry.id) ?? data.orders.get(entry.id)
    if (!order)
      return fail(/*i18n*/ { id: 'ledger.order.notFound', message: '没有这张订单：{id}', values: { id: entry.id } })
    const account = data.accounts.get(order.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.order.accountMissing', message: '订单所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    // 现货平仓单结束以后才处理当时撤掉的止盈止损：只许记这两项
    const aftermath = Object.keys(entry.patch).every((key) => key === 'freed' || key === 'lostStop')
    if (TERMINAL_ORDER_STATES.includes(order.state) && !aftermath)
      return fail(
        /*i18n*/ {
          id: 'ledger.order.alreadyEnded',
          message: '订单 {id} 已结束（{state}），不能再改',
          values: { id: order.id, state: order.state },
        },
      )
    const patch = entry.patch
    const next: Order = { ...order }
    if (patch.state !== undefined) {
      if (!['working', 'partial', 'filled', 'canceled', 'rejected', 'expired'].includes(patch.state as string))
        return fail(/*i18n*/ { id: 'ledger.update.badState', message: 'state 不合法' })
      next.state = patch.state as OrderState
    }
    for (const field of ['qty', 'filledQty'] as const) {
      if (patch[field] === undefined) continue
      const value = normalize(patch[field])
      if (value === null || parseDec(value)!.lt(0) || (field === 'qty' && !parseDec(value)!.gt(0)))
        return fail(
          /*i18n*/ {
            id: 'ledger.update.badDecimalQty',
            message: '{field} 是十进制字符串（qty 大于 0）',
            values: { field },
          },
        )
      next[field] = value
    }
    for (const field of ['price', 'stopPrice', 'avgPrice'] as const) {
      if (patch[field] === undefined) continue
      const value = patch[field] === null ? null : normalize(patch[field])
      if (patch[field] !== null && value === null)
        return fail(
          /*i18n*/ {
            id: 'ledger.update.badDecimalOrNull',
            message: '{field} 是十进制字符串或 null',
            values: { field },
          },
        )
      next[field] = value
    }
    if (patch.triggerPxType !== undefined) {
      if (patch.triggerPxType !== null && !TRIGGER_PX_TYPES.includes(patch.triggerPxType as TriggerPxType))
        return fail(
          /*i18n*/ {
            id: 'ledger.update.badTriggerPxType',
            message: 'triggerPxType 是 {list} 或 null',
            values: { list: TRIGGER_PX_TYPES.join(', ') },
          },
        )
      if (patch.triggerPxType === null || patch.triggerPxType === 'last') delete next.triggerPxType
      else next.triggerPxType = patch.triggerPxType as TriggerPxType
    }
    if (patch.endedAt !== undefined) {
      if (patch.endedAt !== null && (typeof patch.endedAt !== 'number' || !Number.isSafeInteger(patch.endedAt)))
        return fail(/*i18n*/ { id: 'ledger.update.badEndedAt', message: 'endedAt 是 UTC 毫秒或 null' })
      next.endedAt = patch.endedAt as number | null
    }
    if (patch.comment !== undefined) {
      const comment = optText(patch.comment, MAX_NOTE)
      if (comment === undefined)
        return fail(/*i18n*/ { id: 'ledger.update.commentTooLong', message: 'comment 不超过 500 字' })
      next.comment = comment ?? ''
    }
    if (patch.cancelFailed !== undefined) {
      const why = optText(patch.cancelFailed, MAX_NOTE)
      if (why == null)
        return fail(/*i18n*/ { id: 'ledger.update.badCancelFailed', message: 'cancelFailed 是不超过 500 字的原因' })
      next.cancelFailed = why
    }
    if (patch.activeFrom !== undefined) {
      if (!isTime(patch.activeFrom))
        return fail(/*i18n*/ { id: 'ledger.update.badActiveFrom', message: 'activeFrom 要是时间' })
      next.activeFrom = patch.activeFrom
    }
    if (patch.queue !== undefined) {
      if (!Number.isSafeInteger(patch.queue) || (patch.queue as number) < 1)
        return fail(/*i18n*/ { id: 'ledger.update.badQueue', message: 'queue 要是正整数' })
      next.queue = patch.queue as number
    }
    if (patch.triggered === true) next.triggered = true
    if (typeof patch.crossing === 'boolean') next.crossing = patch.crossing
    else if (patch.crossing === null) delete next.crossing
    if (patch.lostStop !== undefined) {
      const why = optText(patch.lostStop, MAX_NOTE)
      if (why == null)
        return fail(/*i18n*/ { id: 'ledger.update.badLostStop', message: 'lostStop 是不超过 500 字的原因' })
      next.lostStop = why
    }
    if (patch.freed !== undefined) {
      const freed = freedOf(patch.freed)
      if (freed === null) return fail(/*i18n*/ { id: 'ledger.update.badFreed', message: 'freed 是委托号的列表' })
      if (freed.length > 0) next.freed = freed
      else delete next.freed
    }
    if (patch.exchangeOrderId !== undefined) {
      const ref = patch.exchangeOrderId === null ? null : text(patch.exchangeOrderId, MAX_ID + 8)
      if (patch.exchangeOrderId !== null && ref === null)
        return fail(/*i18n*/ { id: 'ledger.update.badExchangeOrderId', message: 'exchangeOrderId 不合法' })
      next.exchangeOrderId = ref
    }
    if (patch.deferred !== undefined && optText(patch.deferred, MAX_NOTE) == null)
      return fail(/*i18n*/ { id: 'ledger.update.badDeferred', message: 'deferred 是不超过 500 字的原因' })
    if (patch.parentId !== undefined) {
      const parent = text(patch.parentId, MAX_ID)
      if (parent === null || (order.parentId != null && order.parentId !== parent) || parent === order.id)
        return fail(
          /*i18n*/ { id: 'ledger.order.badParentPatch', message: 'parentId 不合法，或这张订单已经有别的父单' },
        )
      next.parentId = parent
    }
    if (parseDec(next.filledQty)!.gt(parseDec(next.qty)!))
      return fail(/*i18n*/ { id: 'ledger.order.overfilled', message: '已成交量不能大于订单量' })
    const steps = orderSteps(order, next, entry.patch, ctx.now)
    if (steps.length > 0) next.events = [...(order.events ?? []), ...steps]
    touched.set(next.id, next)
    out.push(next)
  }
  return done(
    { orders: [...touched.values()] },
    { message: /*i18n*/ { id: 'ledger.order.updated', message: '更新 {size} 张订单', values: { size: touched.size } } },
  )
}

/**
 * 一次改动记成过程里的哪几步（#1992）：拿到交易所委托号 = ack；价或量变了 = amended（写原值与新值）；状态变了按新状态记。
 * 时刻：结束的步用 endedAt（场所的时钟，回放里是回放的时刻），其余用动作的时刻。旧单没有 events 也照记，从这一步起。
 */
function orderSteps(before: Order, after: Order, patch: Record<string, unknown>, now: number): OrderEvent[] {
  const steps: OrderEvent[] = []
  const at = typeof patch.endedAt === 'number' ? patch.endedAt : now
  if (before.exchangeOrderId == null && after.exchangeOrderId != null && !after.exchangeOrderId.includes(':'))
    steps.push({ time: at, kind: 'ack', note: after.exchangeOrderId })
  const changes: string[] = []
  for (const [field, name] of [
    ['qty', 'qty'],
    ['price', 'price'],
    ['stopPrice', 'stop'],
  ] as const)
    if (before[field] !== after[field]) changes.push(`${name} ${before[field] ?? '-'} → ${after[field] ?? '-'}`)
  if ((before.triggerPxType ?? 'last') !== (after.triggerPxType ?? 'last'))
    changes.push(`trigger ${before.triggerPxType ?? 'last'} → ${after.triggerPxType ?? 'last'}`)
  if (changes.length > 0) steps.push({ time: at, kind: 'amended', note: changes.join('; ') })
  if (typeof patch.deferred === 'string') steps.push({ time: at, kind: 'deferred', note: patch.deferred })
  if (before.state !== after.state && after.state !== 'working') {
    const note = after.state === 'rejected' || after.state === 'canceled' ? after.comment : ''
    steps.push({ time: at, kind: after.state, note })
  }
  return steps
}

function deleteSimple(
  data: LedgerData,
  kind: 'trades' | 'orders' | 'cashflows',
  ids: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(/*i18n*/ { id: 'ledger.delete.agentCannot', message: 'Agent 只能补录，不能删记录；请在界面上删' })
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string'))
    return fail(/*i18n*/ { id: 'ledger.delete.noneSpecified', message: '没有指定要删的记录' })
  const map = data[kind] as Map<string, Trade | Order | Cashflow>
  const removed: (Trade | Order | Cashflow)[] = []
  for (const id of ids as string[]) {
    const record = map.get(id)
    if (!record) return fail(/*i18n*/ { id: 'ledger.delete.notFound', message: '没有这条记录：{id}', values: { id } })
    const account = data.accounts.get(record.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.delete.accountMissing', message: '记录所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    removed.push(kind === 'trades' ? { ...dead(record as Trade, ctx.now), dedupeKey: null } : dead(record, ctx.now))
  }
  return done({ [kind]: removed } as Changes, {
    message: /*i18n*/ { id: 'ledger.delete.done', message: '删除 {length} 条', values: { length: removed.length } },
  })
}

function batchAction(
  data: LedgerData,
  type: 'batch.undo' | 'batch.accept' | 'batch.reject',
  batchId: string,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(/*i18n*/ { id: 'ledger.batch.agentCannot', message: 'Agent 不能确认、撤销批次' })
  const batch = data.batches.get(batchId)
  if (!batch) return fail(/*i18n*/ { id: 'ledger.batch.notFound', message: '没有这个批次' })
  const account = data.accounts.get(batch.accountId)
  if (account) {
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
  }
  if (type === 'batch.accept') {
    if (batch.state !== 'pending')
      return fail(/*i18n*/ { id: 'ledger.batch.notPending', message: '这个批次不在待确认' })
    return done(
      { batches: [{ ...batch, state: 'applied' }] },
      {
        batchId,
        message: /*i18n*/ { id: 'ledger.batch.accepted', message: '已接受 {added} 条', values: { added: batch.added } },
      },
    )
  }
  const required = type === 'batch.undo' ? 'applied' : 'pending'
  if (batch.state !== required)
    return fail(
      type === 'batch.undo'
        ? /*i18n*/ { id: 'ledger.batch.onlyUndoApplied', message: '只能撤销已应用的批次' }
        : /*i18n*/ { id: 'ledger.batch.onlyRejectPending', message: '只能拒绝待确认的批次' },
    )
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
    {
      batchId,
      message: /*i18n*/ {
        id: 'ledger.batch.finished',
        message: '{what}，{removed} 条记录去掉',
        values: {
          what:
            state === 'undone'
              ? /*i18n*/ { id: 'ledger.batch.undone', message: '已撤销' }
              : /*i18n*/ { id: 'ledger.batch.rejected', message: '已拒绝' },
          removed,
        },
      },
    },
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
  if (ctx.origin !== 'ui') return fail(/*i18n*/ { id: 'ledger.playbook.uiOnly', message: '剧本只能在界面上建、改、删' })
  if (action.type === 'playbook.delete') {
    const playbook = data.playbooks.get(action.id)
    if (!playbook) return fail(/*i18n*/ { id: 'ledger.playbook.notFound', message: '没有这个剧本' })
    const trades = [...data.trades.values()].filter((t) => t.playbookId === playbook.id)
    const reviews = [...data.tripReviews.values()].filter((r) => r.playbookId === playbook.id)
    return done(
      {
        playbooks: [dead(playbook, ctx.now)],
        trades: trades.map((t) => ({ ...t, playbookId: null })),
        tripReviews: reviews.map((r) => ({ ...r, playbookId: null })),
      },
      {
        message: /*i18n*/ {
          id: 'ledger.playbook.deleted',
          message: '已删剧本「{name}」，{trades} 笔成交、{reviews} 份复盘不再属于任何剧本',
          values: { name: playbook.name, trades: trades.length, reviews: reviews.length },
        },
      },
    )
  }
  const patch = action.type === 'playbook.create' ? action : action.patch
  const existing = action.type === 'playbook.update' ? data.playbooks.get(action.id) : undefined
  if (action.type === 'playbook.update' && !existing)
    return fail(/*i18n*/ { id: 'ledger.playbook.notFound', message: '没有这个剧本' })
  const name = patch.name === undefined && existing ? existing.name : text(patch.name, MAX_NAME)
  if (!name) return fail(/*i18n*/ { id: 'ledger.playbook.needsName', message: '剧本要有名字（1 到 64 个字）' })
  if (nameTaken(data, name, existing?.id))
    return fail(/*i18n*/ { id: 'ledger.playbook.nameTaken', message: '已经有叫「{name}」的剧本', values: { name } })
  const icon = patch.icon === undefined ? (existing?.icon ?? '') : patch.icon
  const description = patch.description === undefined ? (existing?.description ?? '') : patch.description
  if (typeof icon !== 'string' || icon.trim().length > 16)
    return fail(/*i18n*/ { id: 'ledger.playbook.badIcon', message: '图标是一个表情符号' })
  if (typeof description !== 'string' || description.length > MAX_NOTE)
    return fail(/*i18n*/ { id: 'ledger.fail.descriptionTooLong', message: '说明不超过 500 字' })
  if (!existing && data.playbooks.size >= MAX_PLAYBOOKS)
    return fail(
      /*i18n*/ { id: 'ledger.playbook.tooMany', message: '最多 {MAX_PLAYBOOKS} 个剧本', values: { MAX_PLAYBOOKS } },
    )
  const playbook: Playbook = {
    id: existing?.id ?? `p-${ctx.newId()}`,
    name,
    icon: icon.trim(),
    description,
    createdAt: existing?.createdAt ?? ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done(
    { playbooks: [playbook] },
    {
      id: playbook.id,
      message: existing
        ? /*i18n*/ { id: 'ledger.playbook.updated', message: '已改剧本「{name}」', values: { name } }
        : /*i18n*/ { id: 'ledger.playbook.created', message: '已建剧本「{name}」', values: { name } },
    },
  )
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
  if (ctx.origin !== 'ui')
    return fail(/*i18n*/ { id: 'ledger.tag.uiOnly', message: '标签（错误类型）只能在界面上建、改、删' })
  if (action.type === 'tag.delete') {
    const tag = data.tags.get(action.id)
    if (!tag) return fail(/*i18n*/ { id: 'ledger.tag.notFound', message: '没有这个标签' })
    const reviews = [...data.tripReviews.values()].filter((r) => r.tagIds.includes(tag.id))
    return done(
      {
        tags: [dead(tag, ctx.now)],
        tripReviews: reviews.map((r) => ({ ...r, tagIds: r.tagIds.filter((id) => id !== tag.id) })),
      },
      {
        message: /*i18n*/ {
          id: 'ledger.tag.deleted',
          message: '已删标签「{name}」，{reviews} 份复盘不再带它',
          values: { name: tag.name, reviews: reviews.length },
        },
      },
    )
  }
  const existing = action.type === 'tag.update' ? data.tags.get(action.id) : undefined
  if (action.type === 'tag.update' && !existing)
    return fail(/*i18n*/ { id: 'ledger.tag.notFound', message: '没有这个标签' })
  const patch = action.type === 'tag.create' ? action : action.patch
  const group = action.type === 'tag.create' ? (action.group ?? 'mistake') : existing!.group
  if (!TAG_GROUPS.includes(group))
    return fail(
      /*i18n*/ { id: 'ledger.tag.badGroup', message: '标签的组是 {list}', values: { list: TAG_GROUPS.join(', ') } },
    )
  const name = patch.name === undefined && existing ? existing.name : text(patch.name, MAX_NAME)
  if (!name) return fail(/*i18n*/ { id: 'ledger.tag.needsName', message: '标签要有名字（1 到 64 个字）' })
  if (tagNameTaken(data, group, name, existing?.id))
    return fail(/*i18n*/ { id: 'ledger.tag.nameTaken', message: '已经有叫「{name}」的标签', values: { name } })
  const description = patch.description === undefined ? (existing?.description ?? '') : patch.description
  if (typeof description !== 'string' || description.length > MAX_NOTE)
    return fail(/*i18n*/ { id: 'ledger.fail.descriptionTooLong', message: '说明不超过 500 字' })
  if (!existing && data.tags.size >= MAX_TAGS)
    return fail(/*i18n*/ { id: 'ledger.tag.tooMany', message: '最多 {MAX_TAGS} 个标签', values: { MAX_TAGS } })
  const tag: Tag = {
    id: existing?.id ?? `tg-${ctx.newId()}`,
    group,
    name,
    description,
    createdAt: existing?.createdAt ?? ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done(
    { tags: [tag] },
    {
      id: tag.id,
      message: existing
        ? /*i18n*/ { id: 'ledger.tag.updated', message: '已改标签「{name}」', values: { name } }
        : /*i18n*/ { id: 'ledger.tag.created', message: '已建标签「{name}」', values: { name } },
    },
  )
}

// ---- 意图、策略版本、账户快照、对账记录（#429） ----
// 四类记录的写入形状一样：add 一批（挂一个批次，撤销批次时一起去掉）、update 补证据、delete 软删。
// 谁能写同成交：live / sim / replay 账户只由适配器写，手工、导入账户由界面、导入器写。Agent 一概不写：这四类是系统自己记的事实
// （谁决定、净值、对过账），不是 Agent 补录的账。

type ProvKind = 'intents' | 'strategyVersions' | 'accountSnapshots' | 'reconcileRuns'
type ProvRecord = Intent | StrategyVersion | AccountSnapshot | ReconcileRun
type ProvBase = 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'

const PROV_LABEL: Record<ProvKind, Message> = {
  intents: /*i18n*/ { id: 'ledger.prov.intents', message: '意图' },
  strategyVersions: /*i18n*/ { id: 'ledger.prov.strategyVersions', message: '策略版本' },
  accountSnapshots: /*i18n*/ { id: 'ledger.prov.accountSnapshots', message: '账户快照' },
  reconcileRuns: /*i18n*/ { id: 'ledger.prov.reconcileRuns', message: '对账记录' },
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

function arrivalFrom(value: unknown, now: number): Arrival | null | Message {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.intent.arrivalNotObject', message: 'arrival 要是对象或 null' }
  const bid = optDecimal(value.bid)
  const ask = optDecimal(value.ask)
  const last = optDecimal(value.last)
  const mark = optDecimal(value.mark)
  const source = text(value.source, 32)
  const dataTime = value.dataTime === undefined || value.dataTime === null ? null : value.dataTime
  if (!isTime(value.time) || value.time > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.intent.arrivalBadTime', message: 'arrival.time 要是 UTC 毫秒，不在未来' }
  if (dataTime !== null && (!isTime(dataTime) || dataTime > value.time))
    return /*i18n*/ {
      id: 'ledger.intent.arrivalBadDataTime',
      message: 'arrival.dataTime 要是 UTC 毫秒，不晚于 arrival.time',
    }
  if (bid === undefined || ask === undefined || last === undefined || mark === undefined || !source)
    return /*i18n*/ {
      id: 'ledger.intent.arrivalBadPrices',
      message: 'arrival 的 bid、ask、last、mark 是十进制字符串或 null，source 非空',
    }
  if ((bid === null) !== (ask === null))
    return /*i18n*/ { id: 'ledger.intent.arrivalQuotePair', message: 'arrival 的买一卖一要么都有，要么都没有' }
  for (const price of [bid, ask, last, mark])
    if (price !== null && !parseDec(price)!.gt(0))
      return /*i18n*/ { id: 'ledger.intent.arrivalBadPrice', message: 'arrival 的价格要大于 0' }
  return { time: value.time, bid, ask, last, source, mark, dataTime }
}

function planFrom(value: unknown): IntentPlan | null | Message {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.intent.planNotObject', message: 'plan 要是对象或 null' }
  const reason = typeof value.reason === 'string' && value.reason.length <= MAX_NOTE ? value.reason : null
  const entry = optDecimal(value.entry)
  const stop = optDecimal(value.stop)
  const target = optDecimal(value.target)
  const initialRisk = optDecimal(value.initialRisk)
  if (reason === null)
    return /*i18n*/ {
      id: 'ledger.intent.planBadReason',
      message: 'plan.reason 要是不超过 {MAX_NOTE} 字的字符串',
      values: { MAX_NOTE },
    }
  if (entry === undefined || stop === undefined || target === undefined || initialRisk === undefined)
    return /*i18n*/ {
      id: 'ledger.intent.planBadPrices',
      message: 'plan 的 entry、stop、target、initialRisk 是十进制字符串或 null',
    }
  if (initialRisk !== null && !parseDec(initialRisk)!.gt(0))
    return /*i18n*/ {
      id: 'ledger.intent.planBadRisk',
      message: 'plan.initialRisk 要大于 0（缺就写 null，R 倍数显示不可计算）',
    }
  return { reason, entry, stop, target, initialRisk }
}

function requestFrom(value: unknown): IntentRequest | Message {
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.intent.requestNotObject', message: 'request 要是对象' }
  if (value.side !== 'buy' && value.side !== 'sell')
    return /*i18n*/ { id: 'ledger.intent.requestBadSide', message: 'request.side 是 buy 或 sell' }
  if (!['market', 'limit', 'stop', 'stop_limit'].includes(value.type as string))
    return /*i18n*/ { id: 'ledger.intent.requestBadType', message: 'request.type 不合法' }
  const qty = normalize(value.qty)
  const price = optDecimal(value.price)
  const stopPrice = optDecimal(value.stopPrice)
  if (qty === null || !parseDec(qty)!.gt(0))
    return /*i18n*/ { id: 'ledger.intent.requestBadQty', message: 'request.qty 要大于 0' }
  if (price === undefined || stopPrice === undefined)
    return /*i18n*/ { id: 'ledger.intent.requestBadPrices', message: 'request.price、stopPrice 是十进制字符串或 null' }
  if (typeof value.reduceOnly !== 'boolean')
    return /*i18n*/ { id: 'ledger.intent.requestBadReduceOnly', message: 'request.reduceOnly 要是布尔值' }
  return { side: value.side, type: value.type as OrderType, qty, price, stopPrice, reduceOnly: value.reduceOnly }
}

type IntentFields = Omit<Intent, 'id' | ProvBase>

/** 谁决定、批准、策略这几组字段互相对得上。 */
function intentConsistency(fields: IntentFields, data: LedgerData): Message | null {
  if (!INTENT_BYS.includes(fields.by))
    return /*i18n*/ { id: 'ledger.intent.badBy', message: 'by 是 {list}', values: { list: INTENT_BYS.join(', ') } }
  if (!INTENT_VERDICTS.includes(fields.verdict))
    return /*i18n*/ {
      id: 'ledger.intent.badVerdict',
      message: 'verdict 是 {list}',
      values: { list: INTENT_VERDICTS.join(', ') },
    }
  const assistant = fields.by === 'assistant_approved'
  if (assistant && !fields.agent)
    return /*i18n*/ { id: 'ledger.intent.needsAgent', message: 'assistant_approved 的意图要写是哪个助手提的（agent）' }
  if (!assistant && (fields.agent || fields.approvedBy || fields.approvedAt !== null))
    return /*i18n*/ {
      id: 'ledger.intent.agentFieldsOnly',
      message: 'agent、approvedBy、approvedAt 只属于 assistant_approved',
    }
  if ((fields.approvedBy === null) !== (fields.approvedAt === null))
    return /*i18n*/ { id: 'ledger.intent.approvalPair', message: '批准人和批准时间要么都写，要么都不写' }
  if (fields.verdict === 'approved' && (!assistant || fields.approvedBy === null))
    return /*i18n*/ {
      id: 'ledger.intent.approvedNeedsAssistant',
      message: 'verdict 是 approved 的意图要是 assistant_approved，并写批准人和时间',
    }
  if (fields.by === 'strategy') {
    if (!fields.strategyId)
      return /*i18n*/ { id: 'ledger.intent.strategyNeedsId', message: 'strategy 的意图要写策略编号（strategyId）' }
    if (fields.strategyVersionId !== null) {
      const version = data.strategyVersions.get(fields.strategyVersionId)
      if (!version)
        return /*i18n*/ {
          id: 'ledger.intent.unknownVersion',
          message: '没有这个策略版本（{strategyVersionId}），先 strategyVersion.add',
          values: { strategyVersionId: fields.strategyVersionId },
        }
      if (version.strategyId !== fields.strategyId)
        return /*i18n*/ { id: 'ledger.intent.versionMismatch', message: '策略版本不属于这个策略编号' }
    }
  } else if (fields.strategyId !== null || fields.strategyVersionId !== null)
    return /*i18n*/ {
      id: 'ledger.intent.strategyOnly',
      message: '策略编号和版本只属于 strategy 的意图（人工单明写没有策略）',
    }
  return null
}

function intentFrom(
  input: unknown,
  where: Message,
  data: LedgerData,
  now: number,
): (IntentFields & { id: string | null }) | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const id = input.id === undefined || input.id === null ? null : text(input.id, 32)
  if (
    (input.id !== undefined && input.id !== null && (id === null || !INTENT_ID.test(id))) ||
    (id && data.usedIntentIds.has(id))
  )
    return /*i18n*/ {
      id: 'ledger.intent.badId',
      message: '{where}：id 要是 1 到 32 位字母数字（它同时是发给交易所的客户端订单号），而且没用过',
      values: { where },
    }
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument)
    return /*i18n*/ { id: 'ledger.intent.noInstrument', message: '{where}：instrument 要有品种', values: { where } }
  if (!isTime(input.time) || input.time > now + FUTURE_SKEW)
    return /*i18n*/ {
      id: 'ledger.parse.badPastTime',
      message: '{where}：time 是 UTC 毫秒，不在未来',
      values: { where },
    }
  const request = requestFrom(input.request)
  if (isMessage(request)) return within(where, request)
  const arrival = arrivalFrom(input.arrival, now)
  if (isMessage(arrival)) return within(where, arrival)
  const plan = planFrom(input.plan)
  if (isMessage(plan)) return within(where, plan)
  const rules = input.rulesHit === undefined ? [] : input.rulesHit
  if (
    !Array.isArray(rules) ||
    rules.length > MAX_RULES ||
    rules.some((rule) => typeof rule !== 'string' || rule.length === 0 || rule.length > MAX_ID)
  )
    return /*i18n*/ {
      id: 'ledger.intent.badRulesHit',
      message: '{where}：rulesHit 要是不超过 {MAX_RULES} 条规则名的数组',
      values: { where, MAX_RULES },
    }
  const approvedAt = input.approvedAt === undefined || input.approvedAt === null ? null : input.approvedAt
  if (approvedAt !== null && !isTime(approvedAt))
    return /*i18n*/ {
      id: 'ledger.intent.badApprovedAt',
      message: '{where}：approvedAt 要是 UTC 毫秒或 null',
      values: { where },
    }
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
    ...(isMessage(input.reason) ? { reason: input.reason } : {}),
    request,
    arrival,
    plan,
  }
  for (const key of ['agent', 'approvedBy', 'strategyId', 'strategyVersionId'] as const) {
    const given = input[key]
    if (given !== undefined && given !== null && fields[key] === null)
      return /*i18n*/ {
        id: 'ledger.intent.emptyField',
        message: '{where}：{key} 要是非空字符串',
        values: { where, key },
      }
  }
  const bad = intentConsistency(fields, data)
  return bad ? within(where, bad) : { ...fields, id }
}

function versionFrom(
  input: unknown,
  where: Message,
  now: number,
  versionOf: (id: string) => StrategyVersion | undefined,
): (Omit<StrategyVersion, ProvBase> & { id: string }) | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const strategyId = text(input.strategyId, MAX_STRATEGY_ID)
  const engine = text(input.engine, 32)
  const fingerprint = text(input.fingerprint, 128)
  if (!strategyId || !engine || !fingerprint)
    return /*i18n*/ {
      id: 'ledger.strategy.missingFields',
      message: '{where}：strategyId、engine、fingerprint 要非空',
      values: { where },
    }
  if (!isTime(input.firstSeenAt) || input.firstSeenAt > now + FUTURE_SKEW)
    return /*i18n*/ {
      id: 'ledger.strategy.badFirstSeen',
      message: '{where}：firstSeenAt 是 UTC 毫秒，不在未来',
      values: { where },
    }
  const params = paramsFrom(input.params)
  if (isMessage(params)) return within(where, params)
  const parentId = input.parentId === undefined || input.parentId === null ? null : text(input.parentId, MAX_ID)
  if (parentId === null && input.parentId !== undefined && input.parentId !== null)
    return /*i18n*/ {
      id: 'ledger.strategy.badParentId',
      message: '{where}：parentId 要是字符串或 null',
      values: { where },
    }
  if (parentId !== null) {
    const parent = versionOf(parentId)
    if (!parent)
      return /*i18n*/ {
        id: 'ledger.strategy.noParent',
        message: '{where}：没有上一个版本（{parentId}）',
        values: { where, parentId },
      }
    if (parent.strategyId !== strategyId)
      return /*i18n*/ {
        id: 'ledger.strategy.parentMismatch',
        message: '{where}：上一个版本不是同一个策略编号',
        values: { where },
      }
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

function paramsFrom(value: unknown): Record<string, string> | Message {
  if (value === undefined || value === null) return {}
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.strategy.paramsNotObject', message: 'params 要是键值对象' }
  const entries = Object.entries(value)
  if (entries.length > MAX_PARAMS)
    return /*i18n*/ {
      id: 'ledger.strategy.tooManyParams',
      message: 'params 最多 {MAX_PARAMS} 项',
      values: { MAX_PARAMS },
    }
  const out: Record<string, string> = {}
  for (const [key, item] of entries) {
    if (key.length === 0 || key.length > MAX_NAME || typeof item !== 'string' || item.length > MAX_NOTE)
      return /*i18n*/ {
        id: 'ledger.strategy.badParams',
        message: 'params 的键不超过 {MAX_NAME} 字，值是不超过 {MAX_NOTE} 字的字符串',
        values: { MAX_NAME, MAX_NOTE },
      }
    out[key] = item
  }
  return out
}

type SnapshotFields = Omit<AccountSnapshot, 'id' | ProvBase>

function snapshotFrom(input: unknown, where: Message, now: number): SnapshotFields | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  if (!isTime(input.time) || input.time > now + FUTURE_SKEW)
    return /*i18n*/ {
      id: 'ledger.parse.badPastTime',
      message: '{where}：time 是 UTC 毫秒，不在未来',
      values: { where },
    }
  const equity = normalize(input.equity)
  const wallet = optDecimal(input.wallet)
  const unrealized = optDecimal(input.unrealized)
  const currency = text(input.currency, 16)
  if (equity === null || wallet === undefined || unrealized === undefined || !currency)
    return /*i18n*/ {
      id: 'ledger.snapshot.badAmounts',
      message: '{where}：equity 是十进制字符串，wallet、unrealized 是十进制字符串或 null，currency 非空',
      values: { where },
    }
  if (!SNAPSHOT_SOURCES.includes(input.source as SnapshotSource))
    return /*i18n*/ {
      id: 'ledger.snapshot.badSource',
      message: '{where}：source 是 {list}',
      values: { where, list: SNAPSHOT_SOURCES.join(', ') },
    }
  if (!SNAPSHOT_REASONS.includes(input.reason as SnapshotReason))
    return /*i18n*/ {
      id: 'ledger.snapshot.badReason',
      message: '{where}：reason 是 {list}',
      values: { where, list: SNAPSHOT_REASONS.join(', ') },
    }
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

function runFrom(input: unknown, where: Message, now: number): RunFields | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  if (!isTime(input.from) || !isTime(input.to) || input.from > input.to)
    return /*i18n*/ {
      id: 'ledger.reconcile.badRange',
      message: '{where}：from、to 是 UTC 毫秒，from 不晚于 to',
      values: { where },
    }
  if (!isTime(input.at) || input.at > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.reconcile.badAt', message: '{where}：at 是 UTC 毫秒，不在未来', values: { where } }
  const endpoint = text(input.endpoint, 128)
  if (!endpoint)
    return /*i18n*/ {
      id: 'ledger.reconcile.noEndpoint',
      message: '{where}：endpoint 要写调的接口名',
      values: { where },
    }
  if (!RECONCILE_LAYERS.includes(input.layer as ReconcileLayer))
    return /*i18n*/ {
      id: 'ledger.reconcile.badLayer',
      message: '{where}：layer 是 {list}',
      values: { where, list: RECONCILE_LAYERS.join(', ') },
    }
  const run: RunFields = {
    from: input.from,
    to: input.to,
    layer: input.layer as ReconcileLayer,
    status: input.status as ReconcileStatus,
    counts: input.counts as RunFields['counts'],
    diffs: (input.diffs === undefined ? [] : input.diffs) as ReconcileDiff[],
    ...(input.gaps === undefined ? {} : { gaps: input.gaps as ReconcileGap[] }),
    ...(input.added === undefined ? {} : { added: input.added as number }),
    at: input.at,
    endpoint,
  }
  const bad = runConsistency(run)
  return bad ? within(where, bad) : run
}

const textOrNull = (value: unknown) => value === null || (typeof value === 'string' && value.length <= MAX_NOTE)

/** 差异的可选明细（成交、币种、原因）：没有就算对。 */
function diffDetailOk({ trade, currency, reason }: ReconcileDiff): boolean {
  const tradeOk =
    trade === undefined ||
    (isRecord(trade) &&
      !!text(trade.instrument, MAX_ID) &&
      (trade.side === 'buy' || trade.side === 'sell') &&
      normalize(trade.qty) !== null &&
      normalize(trade.price) !== null &&
      isTime(trade.time) &&
      textOrNull(trade.orderId) &&
      (trade.fee === undefined ||
        trade.fee === null ||
        (isRecord(trade.fee) && normalize(trade.fee.amount) !== null && !!text(trade.fee.currency, MAX_ID))))
  const currencyOk =
    currency === undefined || (isRecord(currency) && textOrNull(currency.ours) && textOrNull(currency.theirs))
  return tradeOk && currencyOk && (reason === undefined || isMessage(reason))
}

const gapsOk = (gaps: unknown): boolean =>
  gaps === undefined ||
  (Array.isArray(gaps) &&
    gaps.length <= RECONCILE_GAP_KINDS.length &&
    gaps.every(
      (gap) =>
        isRecord(gap) &&
        RECONCILE_GAP_KINDS.includes(gap.kind as ReconcileGap['kind']) &&
        isCount(gap.count) &&
        (gap.kind === 'unread'
          ? isTime(gap.from) && gap.to === undefined
          : (gap.from === undefined) === (gap.to === undefined)) &&
        (gap.kind !== 'window' || gap.to !== undefined) &&
        (gap.to === undefined || (isTime(gap.from) && isTime(gap.to) && gap.from < gap.to)) &&
        (gap.instruments === undefined ||
          (Array.isArray(gap.instruments) && gap.instruments.every((item) => !!text(item, MAX_ID)))) &&
        (gap.fills === undefined || (Array.isArray(gap.fills) && gap.fills.every((item) => !!text(item, MAX_ID)))),
    ))

export function runConsistency(run: RunFields): Message | null {
  if (!RECONCILE_STATUSES.includes(run.status))
    return /*i18n*/ {
      id: 'ledger.reconcile.badStatus',
      message: 'status 是 {list}',
      values: { list: RECONCILE_STATUSES.join(', ') },
    }
  const counts = run.counts
  if (!isRecord(counts) || !isCount(counts.ours) || !isCount(counts.theirs) || !isCount(counts.matched))
    return /*i18n*/ { id: 'ledger.reconcile.badCounts', message: 'counts 要有 ours、theirs、matched 三个非负整数' }
  if (counts.matched > Math.min(counts.ours, counts.theirs))
    return /*i18n*/ { id: 'ledger.reconcile.matchedTooMany', message: 'matched 不能比任何一边的条数多' }
  if (!Array.isArray(run.diffs) || run.diffs.length > MAX_DIFFS)
    return /*i18n*/ {
      id: 'ledger.reconcile.tooManyDiffs',
      message: 'diffs 要是不超过 {MAX_DIFFS} 条的数组',
      values: { MAX_DIFFS },
    }
  for (const diff of run.diffs) {
    if (!isRecord(diff) || !RECONCILE_DIFF_KINDS.includes(diff.kind))
      return /*i18n*/ {
        id: 'ledger.reconcile.badDiffKind',
        message: '差异的 kind 是 {list}',
        values: { list: RECONCILE_DIFF_KINDS.join(', ') },
      }
    for (const key of ['ourId', 'theirId', 'field', 'ours', 'theirs'] as const)
      if (diff[key] !== null && (typeof diff[key] !== 'string' || (diff[key] as string).length > MAX_NOTE))
        return /*i18n*/ {
          id: 'ledger.reconcile.badDiffField',
          message: '差异的 {key} 要是字符串或 null',
          values: { key },
        }
    if (!diffDetailOk(diff))
      return /*i18n*/ { id: 'ledger.reconcile.badDiffDetail', message: '差异里的成交、币种或原因不合法' }
  }
  if (!gapsOk(run.gaps) || (run.added !== undefined && !isCount(run.added)))
    return /*i18n*/ { id: 'ledger.reconcile.badGaps', message: 'gaps 要写没核全的原因和笔数，added 是非负整数' }
  if (run.status !== 'incomplete' && run.gaps?.length)
    return /*i18n*/ { id: 'ledger.reconcile.gapsNeedIncomplete', message: '有没核全的原因时 status 是 incomplete' }
  // 窗口超出保留期时记 incomplete，不记 ok：ok 必须真的对上，diff 必须有差异可查
  if (run.status === 'ok' && run.diffs.length > 0)
    return /*i18n*/ { id: 'ledger.reconcile.okHasDiffs', message: 'status 是 ok 就不该有差异' }
  if (run.status === 'diff' && run.diffs.length === 0)
    return /*i18n*/ { id: 'ledger.reconcile.diffNeedsDiffs', message: 'status 是 diff 要列出差异' }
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
  if (ctx.origin === 'agent')
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.agentCannotWrite',
        message: '{label}由网关、服务里的作业和界面记，Agent 不写',
        values: { label: PROV_LABEL[kind] },
      },
    )
  const account = data.accounts.get(accountId)
  if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (!Array.isArray(list) || list.length === 0)
    return fail(/*i18n*/ { id: 'ledger.fail.noRecords', message: '没有记录' })
  if (list.length > MAX_ROWS || data[kind].size + list.length > MAX_ROWS)
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.tooMany',
        message: '最多 {MAX_ROWS} 条{label}',
        values: { MAX_ROWS, label: PROV_LABEL[kind] },
      },
    )
  const batch = `b-${ctx.newId()}`
  const base = { accountId, batchId: batch, origin: ctx.origin, rev: 0, deletedAt: null }
  const records: ProvRecord[] = []
  const versions = new Map<string, StrategyVersion>()
  for (let index = 0; index < list.length; index += 1) {
    const where = /*i18n*/ { id: 'ledger.where.recordNo', message: '第 {n} 条', values: { n: index + 1 } }
    if (kind === 'intents') {
      const parsed = intentFrom(list[index], where, data, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
      const id = parsed.id ?? `i${ctx.newId().replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 32)
      if (data.usedIntentIds.has(id))
        return fail(
          /*i18n*/ {
            id: 'ledger.prov.intentIdUsed',
            message: '{where}：意图 id {id} 没用过才可新增',
            values: { where, id },
          },
        )
      if (records.some((record) => record.id === id))
        return fail(
          /*i18n*/ {
            id: 'ledger.prov.intentIdDuplicate',
            message: '{where}：意图 id {id} 在这一批里重复',
            values: { where, id },
          },
        )
      records.push({ ...parsed, ...base, id })
    } else if (kind === 'strategyVersions') {
      const parsed = versionFrom(list[index], where, ctx.now, (id) => versions.get(id) ?? data.strategyVersions.get(id))
      if (isMessage(parsed)) return fail(parsed)
      if (data.strategyVersions.has(parsed.id) || versions.has(parsed.id))
        return fail(
          /*i18n*/ {
            id: 'ledger.prov.versionRegistered',
            message: '{where}：策略版本 {id} 已经登记过（同一份代码加配置只有一个版本）',
            values: { where, id: parsed.id },
          },
        )
      const record = { ...parsed, ...base }
      versions.set(record.id, record)
      records.push(record)
    } else if (kind === 'accountSnapshots') {
      const parsed = snapshotFrom(list[index], where, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
      records.push({ ...parsed, ...base, id: `s-${ctx.newId()}` })
    } else {
      const parsed = runFrom(list[index], where, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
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
    ...(records.length === 1 ? { id: at(records, 0).id } : {}),
    added: records.length,
    message: /*i18n*/ {
      id: 'ledger.prov.added',
      message: '{pending}新增 {length} 条{label}',
      values: {
        pending: pendingPrefix(batchRecord.state === 'pending'),
        length: records.length,
        label: PROV_LABEL[kind],
      },
    },
  })
}

function updateProvenance(
  data: LedgerData,
  kind: ProvKind,
  updates: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.agentCannotUpdate',
        message: '{label}由网关、服务里的作业和界面记，Agent 不改',
        values: { label: PROV_LABEL[kind] },
      },
    )
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.prov.noneToUpdate', message: '没有指定要改的记录' })
  const touched = new Map<string, ProvRecord>()
  for (const entry of updates as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.patch))
      return fail(/*i18n*/ { id: 'ledger.update.needsIdAndPatch', message: '更新要有 id 与 patch' })
    const record = touched.get(entry.id) ?? (data[kind] as Map<string, ProvRecord>).get(entry.id)
    if (!record)
      return fail(
        /*i18n*/ {
          id: 'ledger.prov.notFound',
          message: '没有这条{label}：{id}',
          values: { label: PROV_LABEL[kind], id: entry.id },
        },
      )
    const account = data.accounts.get(record.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.delete.accountMissing', message: '记录所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    const patch = entry.patch
    const allowed: Record<ProvKind, readonly string[]> = {
      intents: ['verdict', 'rulesHit', 'reason', 'approvedBy', 'approvedAt', 'arrival', 'plan', 'strategyVersionId'],
      strategyVersions: ['engine'],
      accountSnapshots: ['equity', 'wallet', 'unrealized', 'currency', 'source', 'reason'],
      reconcileRuns: ['status', 'counts', 'diffs'],
    }
    const stray = Object.keys(patch).find((key) => !allowed[kind].includes(key))
    if (stray)
      return fail(
        /*i18n*/ {
          id: 'ledger.prov.fieldReadOnly',
          message: '{label}的 {stray} 不能改（可改：{list}）',
          values: { label: PROV_LABEL[kind], stray, list: allowed[kind].join(', ') },
        },
      )
    const next = patchProvenance(data, kind, record, patch, ctx.now)
    if (isMessage(next)) return fail(next)
    touched.set(next.id, next)
  }
  return done({ [kind]: [...touched.values()] } as Changes, {
    message: /*i18n*/ {
      id: 'ledger.prov.updated',
      message: '更新 {size} 条{label}',
      values: { size: touched.size, label: PROV_LABEL[kind] },
    },
  })
}

/** 把补丁合进记录，再整条过一遍和新增同样的校验。 */
function patchProvenance(
  data: LedgerData,
  kind: ProvKind,
  record: ProvRecord,
  patch: Record<string, unknown>,
  now: number,
): ProvRecord | Message {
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
    const parsed = intentFrom(
      { ...intent, ...patch, id: null },
      /*i18n*/ { id: 'ledger.prov.intents', message: '意图' },
      data,
      Math.max(now, intent.time),
    )
    if (isMessage(parsed)) return parsed
    return { ...parsed, ...keep }
  }
  if (kind === 'strategyVersions') {
    const engine = patch.engine === undefined ? (record as StrategyVersion).engine : text(patch.engine, 32)
    if (!engine) return /*i18n*/ { id: 'ledger.strategy.noEngine', message: 'engine 要非空' }
    return { ...(merged as StrategyVersion), ...keep, engine }
  }
  if (kind === 'accountSnapshots') {
    const s = record as AccountSnapshot
    const parsed = snapshotFrom(
      { ...s, ...patch },
      /*i18n*/ { id: 'ledger.prov.snapshot', message: '快照' },
      Math.max(now, s.time),
    )
    if (isMessage(parsed)) return parsed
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
  if (ctx.origin === 'agent')
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.agentCannotDelete',
        message: '{label}由网关、服务里的作业和界面记，Agent 不删',
        values: { label: PROV_LABEL[kind] },
      },
    )
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string'))
    return fail(/*i18n*/ { id: 'ledger.delete.noneSpecified', message: '没有指定要删的记录' })
  const removed: ProvRecord[] = []
  for (const id of ids as string[]) {
    const record = (data[kind] as Map<string, ProvRecord>).get(id)
    if (!record)
      return fail(
        /*i18n*/ {
          id: 'ledger.prov.notFound',
          message: '没有这条{label}：{id}',
          values: { label: PROV_LABEL[kind], id },
        },
      )
    const account = data.accounts.get(record.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.delete.accountMissing', message: '记录所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    removed.push(dead(record, ctx.now))
  }
  return done({ [kind]: removed } as Changes, {
    message: /*i18n*/ {
      id: 'ledger.prov.deleted',
      message: '删除 {length} 条{label}',
      values: { length: removed.length, label: PROV_LABEL[kind] },
    },
  })
}

function reviewAction(
  data: LedgerData,
  action: Extract<LedgerAction, { type: 'review.set' | 'review.delete' }>,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin !== 'ui') return fail(/*i18n*/ { id: 'ledger.review.uiOnly', message: '交易复盘只能在界面上写、删' })
  if (action.type === 'review.delete') {
    const review = data.tripReviews.get(action.id)
    if (!review) return fail(/*i18n*/ { id: 'ledger.review.notFound', message: '没有这份复盘' })
    return done(
      { tripReviews: [dead(review, ctx.now)] },
      { message: /*i18n*/ { id: 'ledger.review.deleted', message: '已删复盘' } },
    )
  }
  const id = text(action.id, MAX_TRIP_ID)
  const account = data.accounts.get(String(action.account))
  if (!id || !account)
    return fail(/*i18n*/ { id: 'ledger.review.needsTrip', message: '复盘要写明是哪一笔交易（id）和它的账户' })
  if (!id.startsWith(`${account.id}|`))
    return fail(/*i18n*/ { id: 'ledger.review.wrongAccount', message: '这笔交易不属于这个账户' })
  if (!isRecord(action.patch)) return fail(/*i18n*/ { id: 'ledger.review.patchNotObject', message: 'patch 要是对象' })
  const existing = data.tripReviews.get(id)
  if (existing && existing.accountId !== account.id)
    return fail(/*i18n*/ { id: 'ledger.review.wrongAccount', message: '这笔交易不属于这个账户' })
  const { note, playbookId, tagIds } = action.patch
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_REVIEW_NOTE))
    return fail(
      /*i18n*/ {
        id: 'ledger.review.noteTooLong',
        message: '复盘笔记不超过 {MAX_REVIEW_NOTE} 字',
        values: { MAX_REVIEW_NOTE },
      },
    )
  if (
    playbookId !== undefined &&
    playbookId !== null &&
    (typeof playbookId !== 'string' || !data.playbooks.has(playbookId))
  )
    return fail(/*i18n*/ { id: 'ledger.review.noPlaybook', message: '没有这个剧本；先 playbook.create' })
  if (tagIds !== undefined) {
    if (!Array.isArray(tagIds) || tagIds.length > MAX_REVIEW_TAGS)
      return fail(
        /*i18n*/ {
          id: 'ledger.review.tooManyTags',
          message: '错误类型最多挂 {MAX_REVIEW_TAGS} 个',
          values: { MAX_REVIEW_TAGS },
        },
      )
    if (new Set(tagIds).size !== tagIds.length)
      return fail(/*i18n*/ { id: 'ledger.review.duplicateTags', message: '错误类型有重复' })
    if (tagIds.some((tagId) => typeof tagId !== 'string' || !data.tags.has(tagId)))
      return fail(/*i18n*/ { id: 'ledger.review.noTag', message: '没有这个标签；先 tag.create' })
  }
  if (!existing && data.tripReviews.size >= MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.review.tooMany', message: '最多 {MAX_ROWS} 份复盘', values: { MAX_ROWS } })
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
  return done(
    { tripReviews: [review] },
    {
      id,
      message: existing
        ? /*i18n*/ { id: 'ledger.review.updated', message: '已改复盘' }
        : /*i18n*/ { id: 'ledger.review.written', message: '已写复盘' },
    },
  )
}

export function applyLedgerAction(
  data: LedgerData,
  action: LedgerAction,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (!isRecord(action) || typeof action.type !== 'string')
    return fail(/*i18n*/ { id: 'ledger.fail.badAction', message: '动作不合法' })
  switch (action.type) {
    case 'account.create': {
      const name = text(action.name, MAX_NAME)
      const currency = text(action.currency, 16)
      if (!name || !currency)
        return fail(
          /*i18n*/ { id: 'ledger.account.needsNameAndCurrency', message: '账户要有名字（1 到 64 个字）和币种' },
        )
      const source = action.source ?? 'manual'
      if (!ACCOUNT_SOURCES.includes(source))
        return fail(
          /*i18n*/ {
            id: 'ledger.account.badSource',
            message: '来源是 {list}',
            values: { list: ACCOUNT_SOURCES.join(', ') },
          },
        )
      if (!isAdapter(ctx.origin) && source !== 'manual' && source !== 'import')
        return fail(/*i18n*/ { id: 'ledger.account.adapterCreates', message: '模拟、回放、实盘的账户只由适配器创建' })
      if (isAdapter(ctx.origin) && (source === 'manual' || source === 'import'))
        return fail(/*i18n*/ { id: 'ledger.account.adapterNoManual', message: '适配器不创建手工、导入账户' })
      if (data.accounts.size >= MAX_ACCOUNTS)
        return fail(
          /*i18n*/ { id: 'ledger.account.tooMany', message: '最多 {MAX_ACCOUNTS} 个账户', values: { MAX_ACCOUNTS } },
        )
      const positionMode = action.positionMode ?? 'netting'
      const costMethod = action.costMethod ?? 'fifo'
      if (positionMode !== 'netting' && positionMode !== 'hedge')
        return fail(/*i18n*/ { id: 'ledger.account.badPositionMode', message: 'positionMode 是 netting 或 hedge' })
      if (costMethod !== 'fifo' && costMethod !== 'average')
        return fail(/*i18n*/ { id: 'ledger.account.badCostMethod', message: 'costMethod 是 fifo 或 average' })
      const external = action.external ?? null
      if (external !== null && (!isRecord(external) || !text(external.provider, 32) || !text(external.ref, MAX_ID)))
        return fail(/*i18n*/ { id: 'ledger.account.badExternal', message: 'external 要有 provider 与 ref' })
      if (external !== null && source === 'manual')
        return fail(/*i18n*/ { id: 'ledger.account.manualNoExternal', message: '手工账户不带 external' })
      let replay: ReplayMeta | null = null
      if (action.replay !== undefined) {
        if (!isAdapter(ctx.origin) || source !== 'replay')
          return fail(
            /*i18n*/ { id: 'ledger.account.replayByAdapter', message: '回放交易的设置只由适配器记在回放账户上' },
          )
        const parsed = replayMetaFrom(action.replay)
        if (isMessage(parsed)) return fail(parsed)
        replay = parsed
      }
      let paper: PaperMeta | null = null
      if (action.paper !== undefined) {
        if (!isAdapter(ctx.origin) || source !== 'paper')
          return fail(
            /*i18n*/ { id: 'ledger.account.paperByAdapter', message: '模拟盘的设置只由适配器记在模拟盘账户上' },
          )
        const parsed = paperMetaFrom(action.paper)
        if (isMessage(parsed)) return fail(parsed)
        paper = parsed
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
        ...(paper ? { paper } : {}),
        archivedAt: null,
        createdAt: ctx.now,
        rev: 0,
        deletedAt: null,
      }
      return done(
        { accounts: [account] },
        { id, message: /*i18n*/ { id: 'ledger.account.created', message: '已建账户「{name}」', values: { name } } },
      )
    }
    case 'account.update': {
      const account = data.accounts.get(action.account)
      if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
      if (
        ctx.origin === 'agent' &&
        (action.patch.costMethod || action.patch.positionMode || action.patch.archived !== undefined)
      )
        return fail(
          /*i18n*/ {
            id: 'ledger.account.agentCannotChange',
            message: 'Agent 不能改记账方法、仓位模式或归档；请在界面上改',
          },
        )
      const next: Account = { ...account }
      const patch = action.patch
      if (patch.name !== undefined) {
        const name = text(patch.name, MAX_NAME)
        if (!name) return fail(/*i18n*/ { id: 'ledger.account.badName', message: '名字 1 到 64 个字' })
        next.name = name
      }
      if (patch.costMethod !== undefined) {
        if (patch.costMethod !== 'fifo' && patch.costMethod !== 'average')
          return fail(/*i18n*/ { id: 'ledger.account.badCostMethod', message: 'costMethod 是 fifo 或 average' })
        next.costMethod = patch.costMethod
      }
      if (patch.positionMode !== undefined) {
        if (patch.positionMode !== 'netting' && patch.positionMode !== 'hedge')
          return fail(/*i18n*/ { id: 'ledger.account.badPositionMode', message: 'positionMode 是 netting 或 hedge' })
        if (
          patch.positionMode !== account.positionMode &&
          [...data.trades.values()].some((t) => t.accountId === account.id)
        )
          return fail(/*i18n*/ { id: 'ledger.account.hasTrades', message: '已经有成交的账户不能改仓位模式' })
        next.positionMode = patch.positionMode
      }
      if (patch.archived !== undefined) next.archivedAt = patch.archived ? ctx.now : null
      if (patch.external !== undefined || patch.replay !== undefined) {
        if (!isAdapter(ctx.origin) || account.source !== 'replay')
          return fail(
            /*i18n*/ { id: 'ledger.account.replayBindByAdapter', message: '回放账户的绑定与进度只由适配器改' },
          )
        if (patch.external !== undefined) {
          const { external } = patch
          if (!isRecord(external) || !text(external.provider, 32) || !text(external.ref, MAX_ID))
            return fail(/*i18n*/ { id: 'ledger.account.badExternal', message: 'external 要有 provider 与 ref' })
          next.external = { provider: external.provider as string, ref: external.ref as string }
        }
        if (patch.replay !== undefined) {
          if (!account.replay)
            return fail(/*i18n*/ { id: 'ledger.account.noReplaySettings', message: '这个账户没有回放交易的设置' })
          const merged = replayMetaFrom({ ...account.replay, ...patch.replay })
          if (isMessage(merged)) return fail(merged)
          next.replay = merged
        }
      }
      if (patch.paper !== undefined) {
        if (!isAdapter(ctx.origin) || account.source !== 'paper' || !account.paper || !isRecord(patch.paper))
          return fail(
            /*i18n*/ { id: 'ledger.account.paperByAdapter', message: '模拟盘的设置只由适配器记在模拟盘账户上' },
          )
        const { commissionRate, commissionMin, stampRate, transferRate, slippageBps, fees } = patch.paper
        const merged = paperMetaFrom({
          ...account.paper,
          ...(commissionRate !== undefined ? { commissionRate } : {}),
          ...(commissionMin !== undefined ? { commissionMin } : {}),
          ...(stampRate !== undefined ? { stampRate } : {}),
          ...(transferRate !== undefined ? { transferRate } : {}),
          ...(slippageBps !== undefined ? { slippageBps } : {}),
          ...(fees !== undefined ? { fees } : {}),
        })
        if (isMessage(merged)) return fail(merged)
        next.paper = merged
      }
      if (patch.venue !== undefined) {
        const bitAccount = account.external?.provider === 'bit'
        if (
          !isAdapter(ctx.origin) ||
          (account.source !== 'sim' && account.source !== 'live') ||
          bitAccount !== (ctx.origin === 'adapter:bit') ||
          (!bitAccount && isRecord(patch.venue) && patch.venue.bit !== undefined)
        )
          return fail(
            /*i18n*/ {
              id: 'ledger.account.venueByAdapter',
              message: '交易所账户的通道状态与对账结果只由适配器记在模拟、实盘账户上',
            },
          )
        const venue = venueMetaFrom(patch.venue)
        if (isMessage(venue)) return fail(venue)
        next.venue = venue
      }
      if (patch.margin !== undefined) {
        if (
          !isAdapter(ctx.origin) ||
          (account.source !== 'replay' &&
            account.source !== 'sim' &&
            account.source !== 'paper' &&
            account.source !== 'live')
        )
          return fail(
            /*i18n*/ {
              id: 'ledger.account.marginByAdapter',
              message: '保证金模式与杠杆只由适配器记在模拟盘、回放、实盘账户上',
            },
          )
        const setting = marginSettingFrom(patch.margin)
        if (isMessage(setting)) return fail(setting)
        const rest = (account.margin ?? []).filter((item) => item.instrument !== setting.instrument)
        if (rest.length >= MAX_MARGIN_SETTINGS)
          return fail(
            /*i18n*/ {
              id: 'ledger.account.tooManyMargins',
              message: '一个账户最多记 {MAX_MARGIN_SETTINGS} 个品种的保证金设置',
              values: { MAX_MARGIN_SETTINGS },
            },
          )
        next.margin = [...rest, setting]
      }
      return done({ accounts: [next] })
    }
    case 'account.reset': {
      if (!isAdapter(ctx.origin))
        return fail(/*i18n*/ { id: 'ledger.account.resetByAdapter', message: '模拟盘重置只由适配器做' })
      const account = data.accounts.get(action.account)
      if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
      if (account.source !== 'paper' || !account.paper)
        return fail(/*i18n*/ { id: 'ledger.account.notPaper', message: '这不是模拟盘账户，不能重置' })
      const ofAccount = <T extends { accountId: string }>(map: Map<string, T>) =>
        [...map.values()].filter((r) => r.accountId === account.id)
      return done(
        {
          accounts: [
            { ...account, paper: { ...account.paper, resets: account.paper.resets + 1, lastResetAt: ctx.now } },
          ],
          trades: ofAccount(data.trades).map((t) => ({ ...dead(t, ctx.now), dedupeKey: null })),
          orders: ofAccount(data.orders).map((o) => dead(o, ctx.now)),
          cashflows: ofAccount(data.cashflows).map((c) => dead(c, ctx.now)),
        },
        {
          id: account.id,
          message: /*i18n*/ {
            id: 'ledger.account.reset',
            message: '模拟盘「{name}」已重置',
            values: { name: account.name },
          },
        },
      )
    }
    case 'account.delete': {
      if (ctx.origin !== 'ui')
        return fail(/*i18n*/ { id: 'ledger.account.deleteUiOnly', message: '删账户只能在界面上做' })
      const account = data.accounts.get(action.account)
      if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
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
        return fail(
          /*i18n*/ {
            id: 'ledger.account.hasRecords',
            message: '账户里还有记录；确认连记录一起删，要带 withRecords: true',
          },
        )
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
        {
          message: /*i18n*/ {
            id: 'ledger.account.deleted',
            message: '已删账户「{name}」',
            values: { name: account.name },
          },
        },
      )
    }
    case 'instrument.upsert': {
      if (ctx.origin === 'agent' && data.instruments.has(isRecord(action.spec) ? String(action.spec.ref) : ''))
        return fail(
          /*i18n*/ {
            id: 'ledger.instrument.agentCannotChange',
            message: 'Agent 不能改已有品种的规格（会改变历史盈亏）；请在界面上改',
          },
        )
      const ref = isRecord(action.spec) ? text(action.spec.ref, MAX_ID) : null
      const spec = specFrom(
        action.spec,
        ref ? data.instruments.get(ref) : undefined,
        /*i18n*/ { id: 'ledger.where.spec', message: '品种规格' },
      )
      if (isMessage(spec)) return fail(spec)
      return done({ instruments: [spec] }, { id: spec.ref })
    }
    case 'trade.add':
      return addTrades(data, action, ctx)
    case 'import.commit':
      return addTrades(data, { ...action, trades: action.rows }, ctx)
    case 'trade.update': {
      if (ctx.origin === 'agent')
        return fail(
          /*i18n*/ { id: 'ledger.trade.agentCannotChange', message: 'Agent 只能补录，不能改已有成交；请在界面上改' },
        )
      const trade = data.trades.get(action.id)
      if (!trade) return fail(/*i18n*/ { id: 'ledger.trade.notFound', message: '没有这笔成交' })
      const account = data.accounts.get(trade.accountId)
      if (!account) return fail(/*i18n*/ { id: 'ledger.trade.accountMissing', message: '成交所属的账户不存在' })
      const denied = writeDenied(account, ctx.origin)
      if (denied) return fail(denied)
      const parsed = parseTrade(
        { ...trade, ...action.patch, instrument: trade.instrument },
        /*i18n*/ { id: 'ledger.where.thisTrade', message: '这笔成交' },
        account,
        data,
        ctx.now,
        new Map(),
      )
      if (isMessage(parsed)) return fail(parsed)
      const key = dedupeKeyOf(parsed, 0)
      const clash = data.dedupe.get(dedupeIndexKey(account.id, key))
      if (clash && clash !== trade.id)
        return fail(/*i18n*/ { id: 'ledger.trade.wouldDuplicate', message: '改完会和另一笔成交重复' })
      const { id, accountId, seq, batchId, origin } = trade
      return done({
        trades: [{ ...parsed, id, accountId, seq, batchId, origin, dedupeKey: key, rev: trade.rev, deletedAt: null }],
      })
    }
    case 'trade.annotate': {
      const trade = data.trades.get(action.id)
      if (!trade) return fail(/*i18n*/ { id: 'ledger.trade.notFound', message: '没有这笔成交' })
      const note = action.note === undefined ? trade.note : optText(action.note, MAX_NOTE)
      const playbookId = action.playbookId === undefined ? trade.playbookId : optText(action.playbookId, MAX_ID)
      if (note === undefined || playbookId === undefined)
        return fail(/*i18n*/ { id: 'ledger.trade.badNote', message: '备注不超过 500 字，剧本 id 不超过 64 字' })
      if (
        action.playbookId !== undefined &&
        playbookId !== null &&
        !ctx.externalPlaybooks &&
        !data.playbooks.has(playbookId)
      )
        return fail(/*i18n*/ { id: 'ledger.review.noPlaybook', message: '没有这个剧本；先 playbook.create' })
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
      return fail(
        /*i18n*/ {
          id: 'ledger.fail.unknownAction',
          message: '没有这个动作：{type}',
          values: { type: String((action as { type: unknown }).type) },
        },
      )
  }
}

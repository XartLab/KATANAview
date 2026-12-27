// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Shared public and internal types, constants, and pure helpers for the
 * execution gateway modules. Leaf module with zero sibling imports.
 */
import type {
  Clock,
  InstrumentInput,
  Ledger,
  PaperFeeTable,
  Account,
  InstrumentSpec,
  LedgerResult,
  MarginMode,
  Money,
  Order,
  ProtectionWatchMode,
  Side,
  TriggerPxType,
  Logger,
  LiquidationLevel,
  OrderPatch,
} from '@katanaview/ledger'
import type { AccountMarginOut, LiquidationReason, MarkSource } from '../margin.ts'
import type { MaintenanceBracket, MarginRules } from '../margin-rules.ts'
import { createVenueExits } from '../venue-exits.ts'
import {
  reject,
  type GatewayResult,
  type Message,
  type OrderRequest,
  type PaperFeed,
  type PaperRules,
  type ReplayPort,
  type Tif,
  type Venue,
  type VenueFactory,
} from '../types.ts'

/** 锁的状态存在本机存储里：刷新页面不会自己解锁，开着的几个标签页共用一份。 */
export const TRADE_LOCK_KEY = 'katana.console.trade-lock'

/** 锁上时拦下的操作（读不到 ATAS 的说法，选更安全的：用户发起的交易操作全拦，**待核对**，见决策记录 0016）。 */
export const LOCKED_OPERATIONS = [
  'place',
  'amend',
  'cancel',
  'close',
  'reverse',
  'flatten',
  'accept',
  'setLeverage',
  'setMarginMode',
] as const

export const MARGIN_PUSH_MS = 100
export const MAX_PENDING = 50
export const MAX_COMMENT = 400

/** 待确认的订单入队后多久没人处理就作废（决策记录 0029：1 小时，Agent 的单过夜价格早就变了）。 */
export const PENDING_ORDER_TTL_MS = 3600_000

/** 改杠杆 / 改保证金模式的请求（一次改一样）。 */
export type MarginChange = { account: string; instrument: string } & (
  | { kind: 'leverage'; leverage: number }
  | { kind: 'mode'; mode: MarginMode }
)

export type PendingBase = {
  id: string
  /** Agent 写的理由。 */
  note: string
  /** 谁提交的（Agent 的授权键 kind:name，决策记录 0018）。 */
  agent: string
  submittedAt: number
  state: 'pending' | 'accepted' | 'rejected' | 'expired'
  /** 接受后下单的结果，或拒绝的原因。 */
  outcome: string
}

export type PendingOrder = PendingBase & { kind?: 'order'; request: OrderRequest }
/** Agent 提交的待确认的改杠杆 / 改保证金模式：同订单一样，人接受了才进 Gateway（决策记录 0026）。 */
export type PendingMarginChange = PendingBase & { kind: 'margin'; change: MarginChange; request?: undefined }
export type PendingExecution = PendingOrder | PendingMarginChange

/** 一次回放交易停下来了（退出回放、跳回实时）：界面据此弹出本次结果；resumable 是还能接着继续（退出）还是已经结束（跳回实时）。 */
export type EndedReplay = { accountId: string; resumable: boolean }

export type GatewayState = {
  locked: boolean
  pending: PendingExecution[]
  /** 刚停下来的那次回放交易，用户关掉结果弹窗后清掉。 */
  ended: EndedReplay | null
  /** 每次变化加一，界面订阅它。 */
  version: number
}

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上，改保证金成功的结果说明
export const changedText = '已改'
export const DIR_ABOVE: Message = /*i18n*/ { id: 'execution.direction.above', message: '高于' }
export const DIR_BELOW: Message = /*i18n*/ { id: 'execution.direction.below', message: '低于' }
/** 网关代管的括号单腿（setBrackets）：held: 还在台账里等入场单成交，emul: 已经按成交量发给场所。 */
export const HELD_PREFIX = 'held:'
export const EMUL_PREFIX = 'emul:'

/** 全平里每一条（账户，品种）的结果。 */
export type FlattenLeg = {
  accountId: string
  instrument: string
  ok: boolean
  message: Message
  /** OKX 现货：不替人卖，跳过。 */
  skipped?: true
}
export type FlattenResult = GatewayResult & { legs: FlattenLeg[] }
/** 几条仓位一起平的结果合成一个；skipped 的不算没平掉，单独写有几个没动。 */
export function flattened(all: FlattenLeg[]): FlattenResult {
  const legs = all.filter((leg) => !leg.skipped)
  const left = all.length - legs.length
  const done = legs.filter((leg) => leg.ok).length
  const untouched: Message = /*i18n*/ {
    id: 'execution.position.spotUntouched',
    message: '现货 {left} 个没动，要卖请逐个平',
    values: { left },
  }
  if (legs.length === 0) return { ...reject('position', untouched), legs: all }
  const told = (message: Message): Message => {
    if (left === 0) return message
    return /*i18n*/ {
      id: 'execution.position.bookJoin',
      message: '{one}；{two}',
      values: { one: message, two: untouched },
    }
  }
  if (done === legs.length)
    return {
      ok: true,
      message: told(/*i18n*/ { id: 'execution.position.closedCount', message: '平了 {done} 条', values: { done } }),
      legs: all,
    }
  return {
    ...reject(
      'position',
      told(
        done === 0
          ? /*i18n*/ {
              id: 'execution.position.closeFailed',
              message: '没有平掉：{message}',
              values: { message: legs[0]!.message },
            }
          : /*i18n*/ {
              id: 'execution.position.closePartial',
              message: '平了 {done} 条，{failed} 条没平：{message}',
              values: { done, failed: legs.length - done, message: legs.find((leg) => !leg.ok)!.message },
            },
      ),
    ),
    legs: all,
  }
}
/** 交易所当场报的一条仓位，qty 是带符号的基础币数量。 */
/** 一份仓位的叫法：全仓多、逐仓空。 */
const bookName = (row: SeenPosition): Message => {
  const long = row.leg === 'long' || (row.leg === 'net' && !row.qty.startsWith('-'))
  const isolated = row.marginMode === 'isolated'
  if (row.leg !== 'net')
    return long
      ? /*i18n*/ { id: 'execution.position.book.long', message: '多仓' }
      : /*i18n*/ { id: 'execution.position.book.short', message: '空仓' }
  if (isolated)
    return long
      ? /*i18n*/ { id: 'execution.position.book.isolatedLong', message: '逐仓多仓' }
      : /*i18n*/ { id: 'execution.position.book.isolatedShort', message: '逐仓空仓' }
  return long
    ? /*i18n*/ { id: 'execution.position.book.crossLong', message: '全仓多仓' }
    : /*i18n*/ { id: 'execution.position.book.crossShort', message: '全仓空仓' }
}
/** 一个品种的几份仓位各自平（反手）的结果合成一个：全成了就是成，有没成的逐个写是哪份、为什么。 */
export function closedEach(rows: readonly SeenPosition[], results: readonly GatewayResult[]): GatewayResult {
  const ids = results.flatMap((result) => (result.ok ? (result.ids ?? (result.id ? [result.id] : [])) : []))
  const failed = results.flatMap((result, index) => (result.ok ? [] : [{ result, name: bookName(rows[index]!) }]))
  const [first] = failed
  if (!first) return { ok: true, ...(ids.length > 0 ? { id: ids[0]!, ids } : {}) }
  if (rows.length === 1) return first.result
  const each = failed.map(({ name, result }): Message => {
    return /*i18n*/ {
      id: 'execution.position.bookFailed',
      message: '{name}没成：{why}',
      values: { name, why: result.message },
    }
  })
  const both = (one: Message, two: Message): Message => {
    return /*i18n*/ { id: 'execution.position.bookJoin', message: '{one}；{two}', values: { one, two } }
  }
  return {
    ...reject(
      first.result.code,
      /*i18n*/ {
        id: 'execution.position.booksPartly',
        message: '{total} 份仓位办成 {done} 份。{list}',
        values: { total: rows.length, done: rows.length - failed.length, list: each.reduce(both) },
      },
    ),
    ...(ids.length > 0 ? { ids } : {}),
  }
}
export type SeenPosition = {
  leg: 'net' | 'long' | 'short'
  qty: string
  marginMode?: MarginMode
  /** 同一个合约还有另一份仓位。 */
  shared?: boolean
  /** 这一份还挂着的单（台账的编号）：仓位没了只收它们，反手等它们没了才反向开。 */
  hanging?: string[]
  /** 平仓前已经撤掉的：编号和写给人看的「数量 @ 价格」。 */
  cleared?: [id: string, text: string][]
}

export type PositionView = {
  accountId: string
  instrument: string
  /** 有符号：多头正、空头负。 */
  qty: string
  avgPrice: string | null
  realizedPnl: Money[]
  fees: Money[]
  /** 回放到的最新价；没有就是 null，浮动盈亏也是 null（不猜）。 */
  last: string | null
  unrealized: Money | null
  /** U 本位永续合约的杠杆与保证金（决策记录 0026）；现货、股票等没有杠杆的品种是 null。 */
  margin: PositionMarginView | null
}

/** 一个永续仓位的保证金与强平读数：全由这里按同一刻的价算好，界面只显示。 */
export type PositionMarginView = {
  mode: MarginMode
  leverage: number
  notional: string | null
  /** 按开仓均价算的初始保证金。 */
  initialMargin: string | null
  maintenanceMargin: string | null
  /** 预估强平价（不含手续费与资金费），按价位往近的一侧取整；价格走不到或缺余额是 null，原因在 liquidationReason。 */
  liquidationPrice: string | null
  liquidationReason: LiquidationReason | null
  /** 现在的价是哪种：标记价，没有就是最新价。 */
  markSource: MarkSource | null
  /** 离强平价还有百分之几（"8.21"）、差多少钱，和它算不算近。 */
  distancePercent: string | null
  distanceGap: string | null
  level: LiquidationLevel
  marginRatio: string | null
  crossPeers: number
}

/** 账户保证金读数里的一份仓位：账户页、仓位簿、图上的仓位线都读它，不各算各的。 */
export type AccountPositionMargin = PositionMarginView & {
  ref: string
  qty: string
  mark: string | null
  /** 行情断开：这份仓位的价停在哪一刻；还在走是 null。 */
  priceStoppedAt: number | null
}

/** 账户手里的每一样（永续、现货、股票）现在值多少：各张表的浮动盈亏都写这里的，不各拿一个价再算。 */
export type AccountHolding = {
  ref: string
  /** 算的是哪一笔仓位（有符号数量、均价）：台账先变、快照还没跟上时，界面靠它认出来。 */
  qty: string
  avgPrice: string | null
  /** 算浮动盈亏用的价和它是哪种；还没有价是 null。 */
  mark: string | null
  markSource: MarkSource | null
  /** 浮动盈亏和它的币种（账户币种以外的不进权益）；没有价是 null。 */
  unrealized: Money | null
  priceStoppedAt: number | null
}

/** 一个品种当前的保证金设置与规则（面板的杠杆行读它）。 */
export type MarginSettingView = {
  mode: MarginMode
  leverage: number
  /** 台账里有没有记过；没有就是规则的默认值。 */
  custom: boolean
  maxLeverage: number
  brackets: readonly MaintenanceBracket[]
}

/** 账户的保证金读数；fundsKnown 为 false（开账户时没填起始资金）时不检查保证金，可用保证金是 null。 */
export type AccountMarginView = Omit<AccountMarginOut, 'positions'> & {
  positions: AccountPositionMargin[]
  /** 手里的每一样；下面的 unrealized 是其中账户币种的合计，权益 = 余额 + 它。 */
  holdings: AccountHolding[]
  /** 有价停住了：最早停的那一刻；都在走是 null。 */
  priceStoppedAt: number | null
  /** 全部仓位的维持保证金之和；全部持仓（含现货）的浮动盈亏之和。有一样缺价是 null。 */
  maintenance: string | null
  unrealized: string | null
  accountId: string
  currency: string
  fundsKnown: boolean
  /** 模拟盘买现货真能花的钱，跟下单时核资金同一个数：合约押着的、现货占着的、挂单冻结的都扣了；不是模拟盘是 null。 */
  spotAvailable: string | null
}

/** 下单前的预估：在账户副本上把这张单真撮合一遍（marginEstimate），after 就是那之后的快照，跟真下单以后读到的是同一种东西。 */
export type MarginEstimate = {
  /** 这张单按撮合出来的价算的名义价值、按杠杆要的保证金。 */
  notional: string
  initialMargin: string
  fees: Money[]
  availableBefore: string | null
  /** 交易所账户是 null：它的强平由交易所算，本机没有它的撮合，不猜。 */
  after: AccountMarginView | null
}

export type ReplayAccountInput = {
  name: string
  currency: string
  /** 这次回放交易的品种（台账品种号）。 */
  instrument: string
  /** 起始资金（入金流水，时间是回放当时的时刻）；不填就不记。 */
  initialCash?: string
  /** 佣金：按成交额的比例（0.0004 是万四）与按每单位数量的固定额，两项相加；默认都是 0。 */
  commissionRate?: string
  commissionPerUnit?: string
  slippageTicks?: number
  limitTouchFills?: boolean
}

/** 开模拟盘账户的输入（#1108）：费率不给用 PAPER_DEFAULTS 里这个市场的默认值。 */
export type PaperAccountInput = {
  name: string
  market: 'ashare' | 'crypto'
  initialCash: string
  currency?: string
  commissionRate?: string
  commissionMin?: string
  stampRate?: string
  transferRate?: string
  /** 比例滑点，基点（#3044）；不给用默认。 */
  slippageBps?: string
  /** 加密：现货、永续各自的挂单 / 吃单费率（#3255）。都不给用 OKX 普通档；只给 commissionRate 是四档同一个数。 */
  fees?: PaperFeeTable
}

/** 改模拟盘的费率与滑点（#3044）：给了的项替换，只影响之后的成交。 */
export type PaperSettingsInput = Partial<
  Pick<PaperAccountInput, 'commissionRate' | 'commissionMin' | 'stampRate' | 'transferRate' | 'slippageBps' | 'fees'>
>

export type GatewayDeps = {
  ledger: Ledger
  storage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void }
  replay: ReplayPort
  /** 模拟盘（#1108）：实时行情与 A 股规则；不给就没有模拟盘场所（账户建不了）。 */
  paper?: { feed: PaperFeed; rules: PaperRules }
  /** 台账里还没有的品种，从这里取规格（品种目录）；认不得返回 null。 */
  specFor: (instrument: string) => InstrumentInput | null
  /**
   * 永续品种的保证金规则（维持保证金率的档位、最大杠杆、默认值），决策记录 0019 说规则跟着品种走：数据源能按品种给就从这里给，
   * 给不出（null 或不传）用 margin-rules.ts 按场所写的默认表。
   */
  marginRulesFor?: (instrument: string) => MarginRules | null
  newId?: () => string
  /** 风控的日界线时钟：默认本机时区的 0 点（同交易日志）；测试传 UTC 的。 */
  clock?: Clock
  /** 风控冷却用的系统时钟（测试注入）。 */
  wallNow?: () => number
  /** 越限状态的定时评估间隔（毫秒）；0 是不开定时器（测试）。默认 1000。 */
  riskPollMs?: number
  /** 日志的写入口（网关不认识应用的日志模块）；不给就不记。 */
  log?: Logger
  /** 包一层场所（测试里换成间谍，服务的装配里以后接别的场所）；Gateway 只调用包出来的这个。 */
  decorateVenue?: (venue: Venue) => Venue
  /**
   * 交易所场所的装配口（#407）：服务里造得出交易所场所（OKX）的代码交一个工厂进来，网关造场所时调它、交进一个读台账的只读句柄；
   * 场所只被网关建，只有网关调它（依赖规则 execution-venues-only-via-gateway 加 single-entrance.test.ts）。
   */
  venues?: readonly VenueFactory[]
  /**
   * 把一组写入放进一个事务（服务里是 SQLite 的 BEGIN IMMEDIATE）；已经在事务里就直接跑。场所的一批动静写进台账、
   * 一次命令的所有写入都经它，要么全有要么全无。不给就直接跑。
   */
  transaction?: <T>(run: () => T) => T
  /**
   * 订单先落盘，再发给场所（决策记录 0029 第 7 节）：before 在场所 submit 之前调，实现里把「在途」记下来并提交事务；
   * after 在场所回话以后调（成功、被拒都调），清掉在途记录。发出去以后没有回话的（崩溃、断线）留在库里，重启后标「待核实」，不自动重发。
   */
  inflight?: {
    before: (orders: { id: string; accountId: string; venue: string }[]) => void
    after: (ids: string[]) => void
    /** 异步场所（交易所）发出后没收到回话的订单：标「待核实」，不自动重发（#407 第 4 条）。 */
    unverified?: (ids: string[]) => void
  }
  /** 重启前留下的待确认订单（服务把它们存在库里）。 */
  initialPending?: PendingExecution[]
  /** 待确认订单作废的时长，默认 PENDING_ORDER_TTL_MS。 */
  pendingTtlMs?: number
  /** 这是预估用的账户副本：不查资金、保证金（要的就是「下了会怎样」），别的规则照旧。 */
  copy?: true
  /** 这张委托是不是「待核实」（发出后没收到场所的回话）：接着继续回放时不把它接回场所，不自动重发。 */
  isUnverified?: (orderId: string) => boolean
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type Prepared = {
  account: Account
  venue: Venue
  spec: InstrumentSpec
  tif: Tif
  qty: string
  price: string | null
  stopPrice: string | null
  takeProfit: string | null
  stopLoss: string | null
  takeProfitTrigger: TriggerPxType | null
  stopLossTrigger: TriggerPxType | null
  ocoGroupId: string | null
  closeOnTrigger: boolean
  comment: string
}

/** Optional behavior flags for position close / reverse operations (ATAS #843). */
export interface ClosePositionOptions {
  /** Whether to automatically cancel non-protective resting orders on the same instrument. Defaults to true. */
  readonly autoCancel?: boolean
}

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
export const CLOSE_COMMENT = '平仓'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
export const REVERSE_COMMENT = '反手'


/** Batch cancel filter for cancelAll(). */
export type CancelFilter = { side?: Side; kind?: 'limit' | 'stop' }

/** Allowed actor for direct execution commands (UI or human-approved Agent order). */
export type By = 'ui' | 'accepted'

/** Check whether an actor is permitted to execute direct gateway mutations. */
export const allowedBy = (by: unknown): by is By => by === 'ui' || by === 'accepted'

/** Standard actor-rejection result when an Agent attempts direct order submission. */
export const actorResult = (): GatewayResult =>
  reject(
    'actor',
    /*i18n*/ {
      id: 'execution.actor.agentCannotPlace',
      message: 'Agent 不能直接下单：提交待确认的订单，由人接受后才进 Gateway',
    },
  )

/** True when an order is still active on a venue or pending fill. */
export const isLiveOrder = (order: Order): boolean => order.state === 'working' || order.state === 'partial'

/** Bracket leg delivery mode: venue-managed, native attached algo, or gateway-held. */
export type LegMode = 'venue' | 'native' | 'held'

/** In-progress remote position-close tracking state. */
export type Closing = {
  ids: Set<string>
  closeIds: string[]
  side: Side | null
  told: boolean
  cleared?: Map<string, string>
}

/** Margin simulation override for what-if leverage/mode validation. */
export type MarginOverride = { ref: string; mode?: MarginMode; leverage?: number }

/** Human or assistant-approved provenance trace attached to ledger intents. */
export type HumanTrace = { by: 'human' | 'assistant_approved'; agent: string | null; intentId: string | null }

/** Multi-level position protection tier (quantity + TP/SL pair). */
export type ProtectionLevel = { qty: string; takeProfit: string; stopLoss: string }

/** Protection update payload for bracketed orders or open positions. */
export type ProtectionInput = {
  takeProfit?: string | null
  stopLoss?: string | null
  takeProfitTrigger?: TriggerPxType | null
  stopLossTrigger?: TriggerPxType | null
  nativeAttach?: boolean
}

/** Position-level protection payload supporting multi-level targets and optimistic concurrency checks. */
export type PositionProtection = ProtectionInput & {
  readonly watchMode?: ProtectionWatchMode
  levels?: readonly ProtectionLevel[]
  positionQty?: string
  expectedExits?: readonly { id: string; rev: number }[]
}

/** Controlled order.update ledger write capability injected exclusively from gateway.ts. */
export type UpdateOrdersFn = (updates: { id: string; patch: OrderPatch }[]) => LedgerResult

/** Controlled account margin write capability injected exclusively from gateway.ts. */
export type WriteAccountMarginFn = (
  accountId: string,
  instrument: string,
  mode: MarginMode,
  leverage: number,
) => LedgerResult

/** Controlled ledger write handle owned exclusively by gateway.ts. */
export type LedgerWriteFn = ReturnType<Ledger['claimAdapter']>

/** Venue-exits manager instance type. */
export type VenueExitsApi = ReturnType<typeof createVenueExits>


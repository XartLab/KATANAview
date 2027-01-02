// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/store'
import { validSlice, followPrice, newSlice } from './slice.ts'
import {
  advanceStop,
  strategyLeg,
  type StrategyAllocation,
  trailOrigin,
  dayWindow,
  localClock,
  unrealizedPnl,
  venueReportedEquity,
  type AccountSnapshot,
  type Cashflow,
  type Clock,
  type DayWindow,
  type EquityReading,
  type LedgerAction,
  type PositionRow,
  type AutoStop,
  type ExitMark,
  validAutoStop,
  type InstrumentInput,
  type Ledger,
  type Prices,
  canon,
  D,
  dec,
  allowsExactClose,
  floorQuantity,
  isMultiple,
  normalize,
  paperFeeItems,
  buyCashNeed,
  checkPaperFees,
  checkPaperRates,
  OKX_REGULAR_FEES,
  paperRatesFor,
  type PaperFeeTable,
  parseDec,
  sellReservation,
  ZERO,
  type Dec,
  type Fee,
  type PaperMeta,
  MARGIN_MODES,
  type Account,
  type InstrumentSpec,
  type LedgerResult,
  type LiquidationMark,
  type PendingLiquidation,
  type MarginMode,
  type Money,
  type Intent,
  type IntentBy,
  type IntentPlan,
  type IntentRequest,
  type IntentVerdict,
  arrivalBook,
  type Order,
  type SliceRun,
  type OrderType,
  type Side,
  type ReconcileRun,
  type Trade,
  type TradeInput,
  type TriggerPxType,
  TRIGGER_PX_TYPES,
  BRACKET_TAG,
  exitLegOf,
  isSliceChild,
  legComment,
  PROTECTION_TAG,
  RESTART_LOST,
  EXIT_LEG_TEXT,
  type ExitLegName,
  bracketEntryOf,
  messageText,
  silentLogger,
  type Logger,
  liquidationDistance,
  type LiquidationLevel,
  PROTECTION_WATCH_MODES,
  type ProtectionWatchMode,
} from '@katanaview/ledger'
import { checkEngineOrder, type EngineBlock, type EngineCall } from './engine-intake.ts'
import { limitUpBlock, type LimitUpApproval } from './limit-up-intake.ts'
import { increasesPosition, restingSameSideQty, type LimitStatus } from './risk/evaluate.ts'
import type { Limit } from './risk/types.ts'
import {
  accountMargin,
  crossCash,
  type CloseFee,
  orderReserveOf,
  type AccountMarginIn,
  type AccountMarginOut,
  type LiquidationReason,
  type MarginInstrumentIn,
  type MarginOrderIn,
  type MarkSource,
  type PositionMarginOut,
  type SpotHoldingIn,
} from './margin.ts'
import { copyAccount } from './account-copy.ts'
import { defaultMarginRules, type MaintenanceBracket, type MarginRules } from './margin-rules.ts'
import {
  classifyAmend,
  classifyCancel,
  classifyMargin,
  classifyPlace,
  classifyProtection,
  type RiskChange,
} from './classify.ts'
import { createOrderRules, type Amendment, type Checked, type OrderFields } from './order-rules.ts'
import { createVenueReports, saved, type ReportedFill, type VenueReportsDeps } from './venue-reports.ts'
import { spotFlatIsSure } from './fill-audit.ts'
import { clientOrderIdOf } from './client-order-id.ts'
import { pickArrival } from './arrival.ts'
import {
  affordable,
  allowanceOf,
  atCost,
  bookClose,
  closedCost,
  isDue,
  liquidationStep,
  liquidationTarget,
  poolsOf,
  takenBy,
  type PartClose,
} from './liquidation.ts'
import { createReplayVenue, type LiquidationHook } from './replay-venue.ts'
import { createVenueExits } from './venue-exits.ts'
import { PAPER_DEFAULTS } from './paper-defaults.ts'
import { isAuctionTif } from './paper-orders.ts'
import { lossPrice, notionalPrice } from './pick-price.ts'
import { createRiskGuard, type AccountRiskView } from './risk-guard.ts'
import {
  DEFAULT_VENUE_CONFIG,
  reject,
  TIFS,
  type GatewayResult,
  type Message,
  type OrderRequest,
  type PaperFeed,
  type PaperRules,
  type ReplayFidelity,
  type ReplayPort,
  type Tif,
  type Venue,
  type VenueResult,
  type VenueFactory,
  type VenueLookup,
  type VenueOrderChange,
  type VenueRestoreIn,
  type VenueFill,
  type VenueUpdate,
} from './types.ts'
import { at, splitPair } from './at.ts'

// Execution Gateway（决策记录 0006、0016）：仓库里唯一能下单、改单、撤单的地方。界面和 Agent 都只经它：
// - 全局交易锁：锁上时一切下单、改单、撤单、平仓、反手都拒（已经挂在场所里的单照常撮合：锁拦的是进口，不冻结市场）。
// - 账户权威与场所：账户来源决定它只能用哪种场所；回放账户只能用回放场所，来源与场所对不上就拒。
// - Agent 只能提交待确认的订单，人确认后才进这里；Agent 不能开关锁，也不能直接下单。
// - 台账里的订单与成交只有这里的写入口（ledger.claimAdapter）写得了；台账的手工补录、导入是「记已经发生的事」，不下单。
// - 永续合约的保证金模式与杠杆（决策记录 0026）：改杠杆、改保证金模式也只经这里，受交易锁、actor 约束；下单前按可用保证金校验。
// 场所撮合出来的成交、委托状态的变化，由这里写进台账（经 ledger 的 LedgerAction）。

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

const MARGIN_PUSH_MS = 100
const MAX_PENDING = 50
const MAX_COMMENT = 400

/** 待确认的订单入队后多久没人处理就作废（决策记录 0029：1 小时，Agent 的单过夜价格早就变了）。 */
export const PENDING_ORDER_TTL_MS = 3600_000

/** 改杠杆 / 改保证金模式的请求（一次改一样）。 */
export type MarginChange = { account: string; instrument: string } & (
  | { kind: 'leverage'; leverage: number }
  | { kind: 'mode'; mode: MarginMode }
)

type PendingBase = {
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
const changedText = '已改'
const DIR_ABOVE: Message = /*i18n*/ { id: 'execution.direction.above', message: '高于' }
const DIR_BELOW: Message = /*i18n*/ { id: 'execution.direction.below', message: '低于' }
/** 网关代管的括号单腿（setBrackets）：held: 还在台账里等入场单成交，emul: 已经按成交量发给场所。 */
const HELD_PREFIX = 'held:'
const EMUL_PREFIX = 'emul:'
/**
 * 该撤的止盈止损没撤掉，隔多久再撤：每次翻倍，最多隔这么久。
 * 起步值，待定（#3648）：一张单头一分钟最多撤 7 次，之后每分钟 1 次。
 */
const CANCEL_AGAIN_MS = 500
const CANCEL_MAX_MS = 60_000
/** 账户连上时，除了持仓再订最近下过单的多少个品种。起步值，待定（#2011）。 */
const WARM_RECENT = 20
/** 台账停下来多久才去订。起步值，待定（#2011）：只要比一批成交入账的间隔长。 */
const WARM_QUIET_MS = 500
const againIn = (tries: number) => Math.min(CANCEL_AGAIN_MS * 2 ** (tries - 1), CANCEL_MAX_MS)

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
  /** 预估强平价（不含资金费），按价位往近的一侧取整；价格走不到或缺余额是 null，原因在 liquidationReason。 */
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

export type MatchingBatch = { atomic: boolean; rollback: (error: unknown) => Message }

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
  transaction?: <T>(run: () => T, batch?: MatchingBatch) => T
  /** 服务在共享行情分发处单独报告撮合失败。未接入时原样抛出。 */
  onMatchingError?: (reason: Message, error: unknown) => void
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

type Prepared = {
  checked: Checked<OrderFields, 'submit'>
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
  autoStop?: AutoStop
  ocoGroupId: string | null
  closeOnTrigger: boolean
  comment: string
}

/** 平仓、反手的可选行为（ATAS #843）。 */
export interface ClosePositionOptions {
  /** 要不要顺手撤掉这个品种上不是保护单的挂单；默认撤。 */
  readonly autoCancel?: boolean
}

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
const CLOSE_COMMENT = '平仓'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const REVERSE_COMMENT = '反手'
/** 平台补穿仓差额的那笔资金流水的备注。 */
/** 强平单的备注：为什么平、按哪个价、断线没有、穿仓差多少。 */
const liquidationComment = (mark: LiquidationMark, currency: string, cross: boolean): string =>
  [
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
    `强平${mark.partial ? '（先减一部分）' : ''}：${mark.source === 'mark' ? '标记价' : '最新价（没有标记价）'} ${mark.mark} 到了强平线`,
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    ...(mark.gap ? ['断线期间越过，恢复后按第一笔行情处理'] : []),
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    ...(mark.shortfall && cross ? [`穿仓 ${mark.shortfall} ${currency}，由平台承担，另记一笔`] : []),
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    ...(mark.shortfall && !cross ? [`穿仓 ${mark.shortfall} ${currency}，不算在账户上，成交价按破产价记`] : []),
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  ].join('；')

export function createGateway(deps: GatewayDeps) {
  const { ledger, storage } = deps
  const log = deps.log ?? silentLogger
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const token = newId().slice(0, 8)
  // 台账里这些记录只有这个写入口写得了（占不到第二次）。
  const record = ledger.claimAdapter('replay')
  let matching: MatchingBatch | undefined
  const write: typeof record = (action) => {
    const result = record(action)
    // 同步落盘异常由台账转成失败结果。撮合中任何一笔失败，必须让最外层事务回滚。
    if (matching && !result.ok) throw new Error(messageText(result.message))
    return result
  }
  const specCache = new Map<string, InstrumentSpec>()
  const commissions = new Map<string, { rate: Dec; perUnit: Dec }>()
  const specOfVenue = (instrument: string) => {
    const spec = specCache.get(instrument)
    return spec
      ? {
          tickSize: spec.tickSize,
          qtyStep: spec.qtyStep,
          minQty: spec.minQty,
          longOnly: spec.allowShort === false,
        }
      : null
  }
  const transaction = deps.transaction ?? (<T>(run: () => T): T => run())
  function reducingNet(account: Account, instrument: string, side: Side): Dec {
    if (account.positionMode !== 'hedge') return dec(netQty(account.id, instrument))
    // 双向账户的场所快照没有配对流水，空快照也要以场所为准。
    if (account.venue?.positions)
      return booksToReduce(account, instrument, side).reduce((sum, book) => sum.plus(dec(book.qty)), ZERO)
    const leg = side === 'sell' ? 'long' : 'short'
    const held = ledger
      .derive()
      .positions(account.id)
      .filter((row) => row.instrument === instrument && row.leg === leg)
      .reduce((sum, row) => sum.plus(dec(row.qty).abs()), ZERO)
    return leg === 'long' ? held : held.negated()
  }

  const reduceRoom = (order: { accountId: string; instrument: string; side: Side }): Dec | null => {
    const account = accountOf(order.accountId)
    if (!account) return null
    const net = reducingNet(account, order.instrument, order.side)
    return D.max(ZERO, order.side === 'sell' ? net : net.negated())
  }
  const onAccepted = (id: string, patch: { queue?: number; crossing?: boolean }) =>
    void write({ type: 'order.update', updates: [{ id, patch }] })
  const triggers = {
    moveStop(id: string, seen: Dec, tick: Dec, parentCost: Dec | null) {
      const order = ledger.orderById(id)
      if (!order?.exit?.auto || !order.stopPrice || order.triggered) return null
      const avg = !parentCost ? heldRow(order.accountId, order.instrument)?.avgPrice : null
      const patch = advanceStop(
        order.exit,
        order.side === 'sell',
        dec(order.stopPrice),
        seen,
        tick,
        parentCost ?? (avg ? dec(avg) : null),
      )
      if (!patch) return null
      const saved = write({ type: 'order.update', updates: [{ id, patch }] })
      return saved.ok ? dec(patch.stopPrice) : null
    },
    triggered: (id: string) => ledger.orderById(id)?.triggered === true,
    trigger: (id: string, triggered: boolean, triggeredDay?: string) =>
      void write({
        type: 'order.update',
        updates: [
          {
            id,
            // 放回没触发时，吃单还是挂单也重新定
            patch: triggered
              ? { triggered, ...(triggeredDay === undefined ? {} : { triggeredDay }) }
              : { triggered, crossing: null },
          },
        ],
      }),
  }
  // 强平（#3260）：只有本机撮合的两个场所（模拟盘、回放）拿得到这个钩子，交易所账户没有入口能走到；下单前预估的副本也不给。
  // 线在哪、到没到都读风险快照那一份计算（marginInput → accountMargin），这里不另算
  let revision = 0
  const lines = new Map<string, { stamp: string; line: ReturnType<LiquidationHook['line']> }>()
  // 每笔逐笔都要问「谁拿着这个品种」：台账没变就不重查
  let factsAt = -1
  const facts = new Map<string, unknown>()
  const fact = <T>(key: string, read: () => T): T => {
    if (factsAt !== revision) {
      facts.clear()
      factsAt = revision
    }
    if (!facts.has(key)) facts.set(key, read())
    return facts.get(key) as T
  }
  const judgedPrice = (account: Account, ref: string) =>
    venueFor(account)?.judgedPrice?.(account, ref) ?? { mark: null, markSource: 'last' as const }
  const judgedInput = (account: Account) => marginInput(account, { priceOf: judgedPrice })
  const liquidationLine: LiquidationHook['line'] = (accountId, instrument) => {
    const { account, held } = fact(`held|${accountId}`, () => {
      const account = accountOf(accountId)
      return { account, held: account ? heldRefs(accountId) : [] }
    })
    if (!account || !held.includes(instrument)) return null
    // 台账没变、别的仓位的价没变，线就没变：一批几千笔行情不用每笔重算
    const others = held.filter((ref) => ref !== instrument)
    const stamp = [revision, ...others.map((ref) => judgedPrice(account, ref).mark)].join('|')
    const key = `${accountId}|${instrument}`
    const known = lines.get(key)
    if (known?.stamp === stamp) return known.line
    const row = accountMargin(judgedInput(account)).positions.find((item) => item.ref === instrument)
    const price = row?.liquidationPrice ? dec(row.liquidationPrice) : null
    const always = price === null && row?.liquidationReason === 'reached'
    const line = row ? { long: dec(row.qty).gt(0), price, always } : null
    // 还没有价时解不出线，等有价再算
    if (row?.mark) lines.set(key, { stamp, line })
    return line
  }
  // 强平的撤单和成交也会同步回报。外层每平一步都会重新读这一池，不从回报里递归强平。
  const liquidating = new Set<string>()
  const liquidation: LiquidationHook = {
    applies: (instrument) => fact(`applies|${instrument}`, () => hasMargin(specKnown(instrument))),
    batch(run, stop, command) {
      if (matching) return run()
      // 下单仍需在发单前保存「在途」。行情和已经触发强平的命令不允许中途提交。
      const { pending, ended } = store.state
      const scope: MatchingBatch = {
        atomic: !command,
        rollback(error) {
          const reason = stop()
          deps.onMatchingError?.(reason, error)
          bump({ pending, ended })
          if (!command && !deps.onMatchingError) throw error
          return reason
        },
      }
      matching = scope
      try {
        return transaction(run, scope)
      } catch (error) {
        return reject('venue', scope.rollback(error))
      } finally {
        matching = undefined
      }
    },
    execute,
    bracketRoom(parentId) {
      const parent = orderOf(parentId)!
      const filled = filledByOrder(parent.accountId, parent.instrument)
      return legsOfEntry(parent).reduce(
        (left, leg) => left.minus(filled.get(leg.id) ?? ZERO),
        filled.get(parentId) ?? ZERO,
      )
    },
    holders: (instrument) =>
      fact(`holders|${instrument}`, () =>
        (ledger.queryAll({ kind: 'accounts' }) as Account[])
          .filter((account) => account.source === 'paper' && heldRefs(account.id).includes(instrument))
          .map((account) => account.id),
      ),
    line: liquidationLine,
    affords: (accountId, instrument, qty, price) => {
      const account = accountOf(accountId)
      const pool =
        account && poolsOf(judgedInput(account)).find((item) => item.rows.some((row) => row.ref === instrument))
      const row = pool?.rows.find((item) => item.ref === instrument)
      if (!account || !pool || !row) return false
      const side = dec(row.qty).gt(0) ? 'sell' : 'buy'
      const closing = closingOf(account, { instrument, side, qty: canon(qty), price: canon(price), liquidity: 'taker' })
      return closing !== null && affordable({ ...closing, allowance: allowanceOf(pool, row, closing) })
    },
    resume(accountId, instrument, time, emit) {
      const pending = ledger.accountById(accountId)?.pendingLiquidations?.find((item) => item.instrument === instrument)
      if (pending) liquidation.run(accountId, { time, gap: pending.gap, pending }, emit)
    },
    run: (accountId, when, emit, before) => {
      if (liquidating.has(accountId)) return false
      liquidating.add(accountId)
      try {
        // 优先止损的同步回报也在这一轮里，不能抢先按普通成交再判一次。
        before?.(accountId)
        return liquidate(accountId, when, emit)
      } finally {
        liquidating.delete(accountId)
      }
    },
  }
  const liquidationDeps = deps.copy ? {} : { liquidation }

  function liquidate(
    accountId: string,
    when: { time: number; gap: boolean; pending?: PendingLiquidation },
    emit: (update: VenueUpdate) => void,
  ): boolean {
    const account = accountOf(accountId)
    if (!account || (account.source !== 'paper' && account.source !== 'replay')) return false
    let acted = false
    let resume = when.pending
    // 每一轮先撤这一池会开仓的挂单再重算；还在线上就平一步，再从头算
    for (let i = 0; i < 1000; i += 1) {
      const waiting = ledger.accountById(accountId)?.pendingLiquidations
      const pending = resume
      const prices = pending?.prices
      const input = prices
        ? marginInput(account, {
            priceOf: (owner, ref) => prices.find((item) => item.ref === ref) ?? judgedPrice(owner, ref),
          })
        : judgedInput(account)
      const pool = poolsOf(input).find((item) => {
        if (pending) return item.rows.some((row) => row.ref === pending.instrument)
        return isDue(item) && !waiting?.some((target) => item.rows.some((row) => row.ref === target.instrument))
      })
      if (!pool) return acted
      if (matching) matching.atomic = true
      const cross = pool.mode === 'cross'
      const opening = pending ? [] : openingOrders(accountId, cross ? undefined : pool.rows[0]!.ref)
      let canceled = false
      for (const order of opening) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
        if (cancelOrder(order, `强平：${cross ? '全仓' : '逐仓'}已到强平线，先撤开仓的挂单`).ok) canceled = true
      }
      if (canceled) continue
      const target = pending
        ? { row: pool.rows.find((item) => item.ref === pending.instrument)!, qty: dec(pending.qty) }
        : liquidationTarget(pool, input, (ref) => dec(ensureSpec(ref)!.qtyStep))
      const { row } = target
      const spec = ensureSpec(row.ref)!
      const want = D.min(target.qty, dec(row.qty).abs())
      const taken = localVenue(account)!.take(account, row.ref, want)
      if (pending && taken.isZero()) return acted
      if (pending || taken.lt(want)) {
        const rest = waiting?.filter((item) => item.instrument !== row.ref) ?? []
        if (taken.lt(want))
          rest.push({
            instrument: row.ref,
            side: dec(row.qty).gt(0) ? 'sell' : 'buy',
            qty: canon(want.minus(taken)),
            gap: when.gap,
            prices:
              prices ??
              pool.rows.map(({ ref, mark, markSource }) => ({ ref, mark: mark!, markSource: markSource ?? 'last' })),
          })
        write({ type: 'account.update', account: accountId, patch: { pendingLiquidations: rest } })
      }
      resume = undefined
      if (taken.isZero()) {
        // 这一笔已经判过，恢复回放不能再把它当成新成交。
        advanceProgress(account, null)
        continue
      }
      const step = liquidationStep(pool, row, taken, input, {
        tickSize: dec(spec.tickSize),
        lots: heldRow(accountId, row.ref)!.lots,
        takerFee: (side, price, qty) => feeTotal(feeFor(account, spec, canon(price), canon(qty), side, 'taker')),
      })
      if (!step.partial)
        for (const order of ordersOf(accountId))
          if (isLiveOrder(order) && order.instrument === step.ref && hasMargin(specKnown(order.instrument)))
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            cancelOrder(order, '强平：仓位没了，止盈止损和只减仓的单跟着撤')
      const mark: LiquidationMark = {
        mark: step.mark,
        source: step.source,
        ...(step.partial ? { partial: true as const } : {}),
        ...(when.gap ? { gap: true as const } : {}),
        ...(step.shortfall.gt(0) ? { shortfall: canon(step.shortfall) } : {}),
      }
      const qty = canon(step.qty)
      const price = canon(step.price)
      // 标记价按本机时钟到达，成交用交易所时间。同毫秒由台账递增的 seq 保证先开后平。
      const [last] = ledger.query({
        kind: 'trades',
        account: accountId,
        instrument: step.ref,
        order: 'desc',
        limit: 1,
      }) as Trade[]
      const time = Math.max(when.time, last?.time ?? when.time)
      const added = write({
        type: 'order.add',
        account: accountId,
        orders: [
          {
            instrument: step.ref,
            side: step.side,
            type: 'market',
            qty,
            reduceOnly: true,
            state: 'working',
            createdAt: time,
            liquidation: mark,
            comment: liquidationComment(mark, account.currency, cross),
          },
        ],
      })
      if (!added.ok || !added.ids) {
        log.error('execution', `强平单没能写进台账：${added.ok ? '没有订单号' : messageText(added.message)}`)
        return acted
      }
      const id = at(added.ids, 0)
      const fills: VenueFill[] = (step.parts ?? [step]).map((part, index) => ({
        accountId,
        orderId: id,
        index: index + 1,
        instrument: step.ref,
        side: step.side,
        price: canon(part.price),
        qty: canon(part.qty),
        time,
        liquidity: 'taker',
        pricing: { basis: 'liquidation', raw: step.mark, slippageBps: '0' },
        liquidationFee: canon(
          step.parts ? step.fee.times(part.qty).div(step.qty).decimalPlaces(8, D.ROUND_DOWN) : step.fee,
        ),
      }))
      for (const fill of fills) execute(fill)
      emit({
        fills,
        tradesRecorded: true,
        orders: [{ orderId: id, state: 'filled', filledQty: qty, avgPrice: price, endedAt: time }],
      })
      acted = true
      log.warn(
        'execution',
        `${account.name} ${step.ref} 强平 ${qty} @${price}：${liquidationComment(mark, account.currency, cross)}`,
      )
    }
    return acted
  }

  const venue = createReplayVenue({
    ...liquidationDeps,
    ...triggers,
    port: deps.replay,
    token,
    specOf: specOfVenue,
    reduceRoom,
    onAccepted,
  })
  const decorated = deps.decorateVenue ? deps.decorateVenue(venue) : venue
  const venues: Venue[] = [decorated]
  const wallNow = deps.wallNow ?? Date.now
  // 待确认订单的时限：队列持久化、浏览器关着也在，所以要有时限
  const pendingTtl = deps.pendingTtlMs ?? PENDING_ORDER_TTL_MS

  // ---- 锁 ----

  let memoryLock = false
  const readLock = (): boolean => {
    try {
      const stored = storage.getItem(TRADE_LOCK_KEY)
      if (stored === null) return memoryLock
      if (stored === '1') return true
      if (stored === '0') return false
      // 读到的既不是 0 也不是 1：当作锁着（不静默放行）
      return true
    } catch {
      return true
    }
  }
  const stopRevision = ledger.store.subscribe(() => void (revision += 1))
  const store = createStore<GatewayState>({
    locked: readLock(),
    pending: deps.initialPending ? structuredClone(deps.initialPending) : [],
    ended: null,
    version: 0,
  })
  const bump = (patch: Partial<GatewayState> = {}) =>
    store.setState((current) => ({ ...current, ...patch, version: current.version + 1 }))
  /** 每次要用锁都现读存储（别的标签页刚改的也算数），并让界面跟上。 */
  const isLocked = (): boolean => {
    const locked = readLock()
    if (locked !== store.state.locked) bump({ locked })
    return locked
  }
  /** 锁或风控存储读不出来的原因；读得出来是 null。 */
  const unreadableReason = (): Message | null => {
    try {
      const stored = storage.getItem(TRADE_LOCK_KEY)
      if (stored !== null && stored !== '0' && stored !== '1')
        return /*i18n*/ { id: 'execution.lock.contentUnreadable', message: '交易锁的存储内容读不出来' }
    } catch {
      return /*i18n*/ { id: 'execution.lock.storageUnreadable', message: '交易锁的存储读不出来' }
    }
    return guard.status() === 'unreadable'
      ? /*i18n*/ { id: 'execution.risk.storageUnreadable', message: '风险限额的存储读不出来' }
      : null
  }
  /**
   * 按动作对敞口的影响放行（决策记录 0029 第 4 节）：锁着（或锁、风控的存储读不出来）时，
   * 减少敞口和不增加敞口的放行；增加敞口的、分类算不出的（null）一律拒。没锁就全放行。
   */
  function lockGate(exposure: RiskChange | null): GatewayResult | null {
    const unreadable = unreadableReason()
    if (unreadable === null && !isLocked()) return null
    if (exposure === 'reduce' || exposure === 'neutral') return null
    return reject(
      'locked',
      unreadable !== null
        ? /*i18n*/ {
            id: 'execution.lock.unreadableAsLocked',
            message: '{unreadable}，按锁着处理：只许减仓，这个动作会增加敞口',
            values: { unreadable },
          }
        : /*i18n*/ { id: 'execution.lock.reduceOnlyIncreases', message: '交易已锁定，只许减仓：这个动作会增加敞口' },
    )
  }
  const lockEngaged = (): boolean => isLocked() || unreadableReason() !== null

  // ---- 读台账 ----

  const accountOf = (id: unknown): Account | undefined =>
    typeof id === 'string' ? (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((a) => a.id === id) : undefined
  // 交易所算法单拆出来的子单由交易所管：父单已经占了全部额度，也只能停父单，这里一律不看子单。
  const ordersOf = (accountId?: string): Readonly<Order>[] =>
    (accountId === undefined ? (ledger.queryAll({ kind: 'orders' }) as Order[]) : ledger.ordersView(accountId)).filter(
      (order) => !isSliceChild(order),
    )
  const orderOf = (id: unknown): Order | undefined => {
    const order = typeof id === 'string' ? ledger.orderById(id) : undefined
    return order && !isSliceChild(order) ? order : undefined
  }
  const isLiveOrder = (order: Pick<Order, 'state'>) => order.state === 'working' || order.state === 'partial'
  // 发单的 settled 可能迟于第一次改单。只认改单拒绝、括号回执或台账已确认的目标值。
  const amending = new Map<string, Amendment | 'bracket'>()
  /** 还没确认的改单要改成的数量。 */
  const amendedQty = (id: string) => {
    const patch = amending.get(id)
    return patch === undefined || patch === 'bracket' ? undefined : patch.qty
  }
  const amendPending = () =>
    reject('venue', /*i18n*/ { id: 'execution.venue.amendPending', message: '上一次修改还没确认' })
  function reconcileAmendments() {
    for (const [id, patch] of amending) {
      const order = ledger.orderById(id)
      if (
        !order ||
        !isLiveOrder(order) ||
        (patch !== 'bracket' &&
          (patch.qty === undefined || dec(patch.qty).eq(order.qty)) &&
          (patch.price === undefined || (order.price !== null && dec(patch.price).eq(order.price))) &&
          (patch.stopPrice === undefined || (order.stopPrice !== null && dec(patch.stopPrice).eq(order.stopPrice))) &&
          (patch.triggerPxType === undefined || // 台账不存 last：没写就是最新价
            patch.triggerPxType === (order.triggerPxType ?? 'last')))
      )
        amending.delete(id)
    }
  }
  function sendAmend(
    target: Venue,
    id: string,
    patch: Checked<Amendment, 'amend'>,
  ): VenueResult & { update?: VenueUpdate } {
    if (amending.has(id)) return amendPending()
    const result = target.amend(id, patch)
    if (result.ok && result.pending) amending.set(id, patch)
    return result
  }
  // 场所按交易所精确认：声明了 provider 的场所只接那一家的账户，OKX 与回放的场所没声明，别家的账户绝不落到它们上。同一种来源（sim、live）下有不止一个交易所场所
  // 外部引擎的账户由引擎自己下单（它的单只经回报进台账），网关这边没有它的场所：人在面板上对它下单、改单、平仓一律没有场所可走
  // BIT 的账户同步只读，不能按 live 来源回落到其他交易所。
  const venueProviderOf = (account: Account) => {
    const provider = account.external?.provider
    const exchange = account.source === 'sim' || account.source === 'live'
    return exchange && provider !== 'okx' ? provider : undefined
  }
  const venueFor = (account: Account): Venue | undefined =>
    account.external?.provider === 'engine' || account.external?.provider === 'bit'
      ? undefined
      : venues.find((item) => item.source === account.source && item.provider === venueProviderOf(account))

  function localVenue(account: Account | undefined) {
    if (deps.copy) return null
    return account?.source === 'paper' ? paperMade : account?.source === 'replay' ? venue : null
  }

  // 本地命令和它同步引起的撤单、成交与重判共用最外层事务。交易所保留原有发单提交点。
  function command<T>(accountId: unknown, run: () => T) {
    const target = matching ? null : localVenue(accountOf(accountId))
    return target ? target.command(run) : run()
  }

  function accountCommand<A extends unknown[]>(run: (accountId: string, ...args: A) => GatewayResult) {
    return (accountId: string, ...args: A) => command(accountId, () => run(accountId, ...args))
  }

  function orderCommand<A extends unknown[]>(run: (orderId: string, ...args: A) => GatewayResult) {
    return (id: string, ...args: A) => command(ledger.orderById(id)?.accountId, () => run(id, ...args))
  }

  function stoppedFor(accountId: unknown) {
    if (!venue.stopped?.() && !paperMade?.stopped?.()) return null
    const account = accountOf(accountId)
    const reason = account && venueFor(account)?.stopped?.()
    return reason ? reject('venue', reason) : null
  }

  const storedSpec = (instrument: string) =>
    specCache.get(instrument) ??
    (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)

  /** result 给了就用它看写的结果（回报入账时落盘失败要抛，跟着整批回滚）。 */
  function ensureSpec(
    instrument: string,
    result: (written: LedgerResult) => LedgerResult = (written) => written,
  ): InstrumentSpec | null {
    const cached = specCache.get(instrument)
    if (cached) return cached
    let spec = storedSpec(instrument)
    if (!spec) {
      const input = deps.specFor(instrument)
      if (!input) return null
      if (!result(write({ type: 'instrument.upsert', spec: input })).ok) return null
      spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    } else {
      const input = deps.specFor(instrument)
      if (input?.minQty !== undefined && (input.minQty !== spec.minQty || input.qtyStep !== spec.qtyStep)) {
        if (
          !result(write({ type: 'instrument.upsert', spec: { ...spec, minQty: input.minQty, qtyStep: input.qtyStep } }))
            .ok
        )
          return null
        spec = storedSpec(instrument)
      } else if (
        spec.dustBelow === undefined &&
        input?.dustBelow !== undefined &&
        result(write({ type: 'instrument.upsert', spec: { ...spec, dustBelow: input.dustBelow } })).ok
      )
        spec = storedSpec(instrument)
    }
    if (spec) specCache.set(instrument, spec)
    return spec ?? null
  }

  /** 这个账户下单用的规格：台账那份是行情用的公开规格，场所说这个账户的步长、最小量不同就用场所的。 */
  function specOn(account: Account | undefined, instrument: string): InstrumentSpec | null {
    const spec = ensureSpec(instrument)
    const own = spec && account ? venueFor(account)?.lot?.(account, instrument) : null
    return spec && own ? { ...spec, ...own } : spec
  }

  // 交易所账户的回报写入（#1459）：账户、委托、成交、持仓对齐只经这里写，占的是 adapter:okx 写入口，下单不走它
  const adapterWriters = new Map<string, (request: LedgerAction) => LedgerResult>()
  const reportsDeps = (adapter: string): VenueReportsDeps => {
    const adapterWrite = ledger.claimAdapter(adapter)
    adapterWriters.set(adapter, adapterWrite)
    return {
      ledger,
      write: adapterWrite,
      clock: deps.clock,
      ensureSpec: (instrument) => ensureSpec(instrument, saved),
      transaction: (run) => {
        try {
          return transaction(run)
        } catch (error) {
          // 这个事务里新写的品种规格跟着回滚了，缓存里的不能再用
          specCache.clear()
          throw error
        }
      },
      now: () => wallNow(),
      log,
      followUp: (fills, first) => reportFollowUp(fills, first),
      updated: () => attempt('replace entry', settleReplacements),
      changed: () => {
        // 撤单回报提交后才清标记，避免回滚漏撤，也别让已结束的单把后续回报一直拆成单条事务。
        for (const id of sweeping) {
          const order = ledger.orderById(id)
          if (order && !isLiveOrder(order)) sweeping.delete(id)
        }
        reconcileAmendments()
        if (reportFollowUp()) followUps()
        else {
          if (adapter === 'okx') sweepVenueExits()
          if (exits.active()) attempt('close or reverse', exits.step)
        }
        attempt('notify', bump)
      },
      // OKX 把括号单的止盈止损挂成同一项算法单（共用一个客户端号，#2332）；QMT 的子单各是各的单
      nativeBracket: adapter === 'okx',
      siblingsClosed: (closed) => {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
        for (const order of closed) dueSibling(order, '对侧成交，随之撤销')
        cancelSiblings()
      },
    }
  }

  // 入账以后的动作（发代管的止损、撤残留的单、走平仓步骤）跟入账分开失败：哪一步抛错都只影响它自己，记下来，
  // 下一条回报或下一秒（tick）从台账现在的样子重做，一直到做成。止损没发出去不能没人管。
  let followUpsDue = false
  const failedSteps = new Set<string>()
  const siblingsDue = new Map<string, { order: Order; why: string; tries: number; next: number }>()
  const dueSibling = (order: Order, why: string) => {
    if (!siblingsDue.has(order.id)) siblingsDue.set(order.id, { order, why, tries: 0, next: 0 })
  }
  function attempt(what: string, run: () => void): boolean {
    try {
      run()
      if (failedSteps.delete(what)) log.info('execution', `${what} 重试做成了`)
      return true
    } catch (error) {
      followUpsDue = true
      // 每秒重试一次，同一步只在头一次报
      if (!failedSteps.has(what)) log.error('execution', `${what} 没做成，每秒重试到做成为止：${String(error)}`)
      failedSteps.add(what)
      return false
    }
  }
  function followUps() {
    followUpsDue = false
    // 交易所的回报直接写台账（不经 persist）：网关代管的括号单腿在这里跟上入场单的成交
    const parents = new Set(
      ordersOf()
        .filter(
          (order) =>
            isHeldLeg(order) &&
            order.parentId &&
            (isLiveOrder(order) || (order.state === 'filled' && isLiveOrder(orderOf(order.parentId) ?? order))),
        )
        .map((order) => order.parentId!),
    )
    for (const id of parents) attempt(`exit legs of ${id}`, () => syncHeldLegs(id))
    sweepVenueExits()
    attempt('close or reverse', exits.step)
    cancelSiblings()
  }
  /**
   * 一对止盈止损里一边成交，让场所去撤交易所那边的另一边。交易所自己成对的（台账已经收掉）撤一次就行；
   * 别的要等交易所说撤了才算（#3620）：没撤成的隔一会儿再撤，一直到它结束。
   */
  function cancelSiblings() {
    for (const [id, due] of siblingsDue) {
      const account = accountOf(due.order.accountId)
      const target = account ? venueFor(account) : undefined
      const order = orderOf(id)
      const open = order !== undefined && isLiveOrder(order)
      const paired = target?.nativeBracket === true && isBracketLeg(due.order)
      if (!target || target.source === 'replay' || (!open && !paired)) {
        siblingsDue.delete(id)
        continue
      }
      const at = Date.now()
      if (at < due.next) continue
      due.next = at + againIn(due.tries + 1)
      due.tries += 1
      const done = attempt(`cancel ${id}`, () => {
        if (open) cancelOrder(order, due.why)
        else target.cancel(id, due.why)
      })
      if (done && !open) siblingsDue.delete(id)
    }
  }

  // A 股 QMT 的回报占自己的写入口 adapter:qmt（#1697），记录的来源不会错标成 okx；两份回报按账户身份的 provider 分发
  const { claimSlice, ...okxReports } = createVenueReports(reportsDeps('okx'))
  const binanceReports = createVenueReports(reportsDeps('binance'))
  const qmtReports = createVenueReports(reportsDeps('qmt'))
  // 外部引擎（k-atana）的成交走同一条回报路，占自己的写入口 adapter:engine
  const engineReports = createVenueReports(reportsDeps('engine'))
  const bitReports = createVenueReports({ ...reportsDeps('bit'), changed: () => bump() })
  const reportsOf = (identity: { provider: string }) => {
    if (identity.provider === 'bit') return bitReports
    if (identity.provider === 'qmt') return qmtReports
    if (identity.provider === 'binance') return binanceReports
    return identity.provider === 'engine' ? engineReports : okxReports
  }
  const reports: typeof okxReports = {
    link: (identity, state, hedge) => {
      reportsOf(identity).link(identity, state, hedge)
      if (state === 'disconnected') {
        const account = (ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
          (item) => item.external?.provider === identity.provider && item.external.ref === identity.ref,
        )
        if (account) exits.onDisconnect(account.id)
      }
    },
    startup: () => {
      okxReports.startup('okx')
      binanceReports.startup('binance')
      qmtReports.startup('qmt')
      engineReports.startup('engine')
      bitReports.startup('bit')
    },
    snapshot: (identity, data) => {
      // 重新对过账：上次没撤掉的残留止损再试一次
      sweeping.clear()
      for (const { cleared } of closing.values()) cleared?.clear()
      return reportsOf(identity).snapshot(identity, data)
    },
    update: (identity, data) => reportsOf(identity).update(identity, data),
    updateAll: (identity, list) => reportsOf(identity).updateAll(identity, list),
    begin: (identity, hedge, at) => reportsOf(identity).begin(identity, hedge, at),
    fillsState: (identity, keys) => reportsOf(identity).fillsState(identity, keys),
    split: (accountId, instrument) =>
      okxReports.split(accountId, instrument) || binanceReports.split(accountId, instrument),
    exchangePosition: (accountId, instrument) =>
      okxReports.exchangePosition(accountId, instrument) ??
      binanceReports.exchangePosition(accountId, instrument) ??
      qmtReports.exchangePosition(accountId, instrument),
    unresolvedSides: (identity, data) => reportsOf(identity).unresolvedSides(identity, data),
    cacheSize: () => {
      const sizes = [okxReports, binanceReports, qmtReports, engineReports, bitReports].map((item) => item.cacheSize())
      return {
        sides: sizes.reduce((sum, item) => sum + item.sides, 0),
        legClaims: sizes.reduce((sum, item) => sum + item.legClaims, 0),
      }
    },
  }

  const netQty = (accountId: string, instrument: string): string =>
    ledger
      .derive()
      .positions(accountId)
      .find((row) => row.instrument === instrument && row.leg === 'net')?.qty ?? '0'
  const rules = createOrderRules({ ordersOf, netQty, isLiveOrder, reduceRoom, specOf: storedSpec, amendedQty })

  // ---- 风控（决策记录 0021、#3755） ----

  const riskClock = deps.clock ?? localClock

  function recordInitialSnapshot(accountId: string, time: number, cash: string, currency: string) {
    const win = dayWindow(riskClock, time)
    const reason = time <= win.start + 60_000 ? ('day_roll' as const) : ('cashflow' as const)
    write({
      type: 'snapshot.add',
      account: accountId,
      snapshots: [{ time, equity: cash, wallet: cash, unrealized: '0', currency, source: 'derived', reason }],
    })
  }

  function equityOf(
    account: Account,
    positions: readonly PositionRow[],
    specs: ReadonlyMap<string, InstrumentSpec>,
    lossPrices: Prices,
    now: number,
  ): EquityReading | null {
    if (account.venue || (account.external && account.source !== 'replay')) return venueReportedEquity(account)
    const summary = ledger.derive().summary(account.id)
    if (!summary) return null
    if (!fundsKnown(account) && !summary.cashflows.some((flow) => flow.currency === account.currency)) return null
    let unrealized = ZERO
    for (const row of positions) {
      if (dec(row.qty).isZero()) continue
      const spec = specs.get(row.instrument)
      const last = lossPrices.get(row.instrument)
      if (!spec || last === undefined) return null
      const money = unrealizedPnl({ qty: row.qty, avgPrice: row.avgPrice, lots: row.lots }, spec, last)
      if (!money || money.currency !== account.currency) return null
      unrealized = unrealized.plus(dec(money.amount))
    }
    const wallet = dec(summary.balance)
    // derived 权益把台账里已入账的全部流水与成交都算进来了；读数时刻至少不早于它们，避免回放钟尚未前进时把已含入余额的流水排除
    let at = now
    for (const flow of ledger.queryAll({ kind: 'cashflows', account: account.id }) as Cashflow[]) {
      if (flow.deletedAt === null && flow.time > at) at = flow.time
    }
    for (const trade of ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[]) {
      if (trade.deletedAt === null && trade.time > at) at = trade.time
    }
    return {
      equity: canon(wallet.plus(unrealized)),
      currency: account.currency,
      wallet: canon(wallet),
      unrealized: canon(unrealized),
      source: 'derived',
      at,
    }
  }

  function ensureDaySnapshot(account: Account, window: DayWindow, _now: number, equity: EquityReading | null) {
    if (!equity) return
    // 断线的交易所账户不存日切起点；不是今天窗口内的旧读数也不能冒充今日起点（#3755）
    if (account.venue?.link === 'disconnected') return
    if (equity.at < window.start || equity.at >= window.end) return
    const existing = ledger.queryAll({ kind: 'accountSnapshots', account: account.id }) as AccountSnapshot[]
    if (
      existing.some(
        (snap) =>
          snap.deletedAt === null &&
          snap.time >= window.start &&
          snap.time < window.end &&
          snap.currency === equity.currency,
      )
    )
      return
    const run =
      account.source === 'manual' || account.source === 'import'
        ? (request: LedgerAction) => ledger.action(request, 'ui')
        : account.source === 'paper' || account.source === 'replay'
          ? write
          : account.external?.provider
            ? adapterWriters.get(account.external.provider)
            : undefined
    if (!run) return
    run({
      type: 'snapshot.add',
      account: account.id,
      snapshots: [
        {
          time: equity.at,
          equity: equity.equity,
          wallet: equity.wallet,
          unrealized: equity.unrealized,
          currency: equity.currency,
          source: equity.source,
          reason: 'day_roll',
        },
      ],
    })
  }

  const guard = createRiskGuard({
    ledger,
    storage,
    clock: deps.clock,
    wallNow: deps.wallNow,
    newId,
    log,
    accountOf,
    venueFor,
    cancelIncreasing: (accountId, why) => {
      const result = command(accountId, () => {
        let cancelled = 0
        const account = accountOf(accountId)
        const local = localVenue(account)
        const reserved = new Map<string, Dec>()
        const live = ordersOf(accountId).filter(
          (order) => isLiveOrder(order) && exitLegOf(order) === null && !isBracketLeg(order),
        )
        // 跟锁内全撤一样，先判完再撤，避免先撤的反向单改变其他条件单的判断（#1991）。
        const kept = new Set(live.filter((o) => (o.type === 'stop' || o.type === 'stop_limit') && mayProtect(o)))
        for (const order of live) {
          const { instrument, side } = order
          const safe = reduceOnlyOf(order) === true
          if (kept.has(order)) {
            if (!safe) local?.restrictOrder(order.id)
            continue
          }
          const qty = dec(order.qty).minus(order.filledQty)
          const key = side + instrument
          const used = reserved.get(key) ?? ZERO
          if (safe || (local && !increasesPosition({ side, qty }, dec(netQty(accountId, instrument)), used))) {
            // 保护单可能先成交，留下的普通单也必须在撮合时按剩余仓位封顶。
            if (!safe) local?.restrictOrder(order.id)
            reserved.set(key, used.plus(qty))
            continue
          }
          if (cancelOrder(order, why).ok) cancelled += 1
        }
        return cancelled
      })
      return typeof result === 'number' ? result : 0
    },
    onChange: () => bump(),
    notionalPriceOf: (account, ref) => notionalPrice(venueFor(account), account, ref).mark,
    lossPriceOf: (account, ref, qty) => lossPrice(venueFor(account), account, ref, qty),
    equityOf,
    ensureDaySnapshot,
  })
  const pollMs = deps.riskPollMs ?? 1000
  const poll = pollMs > 0 ? setInterval(() => guard.syncAll(), pollMs) : null
  ;(poll as { unref?: () => void } | null)?.unref?.()

  // ---- 保证金（决策记录 0026） ----
  // 永续（U 本位线性）合约有杠杆和保证金模式；现货、股票等没有，下面的检查对它们一律放行，行为跟以前一样。
  // 杠杆和模式按（账户，品种）记在台账的账户上（Account.margin），没记过的用规则的默认值；仓位的保证金、可用保证金都是从成交和最新价现算的，不落盘。
  // 开账户时没填起始资金的账户不检查保证金（没有钱包余额就没有可用保证金可比，0017 原来就不查资金），读数里标 fundsKnown: false。

  const rulesOf = (ref: string): MarginRules => deps.marginRulesFor?.(ref) ?? defaultMarginRules(ref)
  const hasMargin = (spec: Pick<InstrumentSpec, 'kind'> | undefined): boolean => spec?.kind === 'linear'
  const heldRefs = (accountId: string): string[] => [
    ...new Set(
      ledger
        .derive()
        .positions(accountId)
        .filter((row) => !dec(row.qty).isZero())
        .map((row) => row.instrument),
    ),
  ]
  const specKnown = (ref: string): InstrumentSpec | undefined =>
    specCache.get(ref) ??
    (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === ref)
  const fundsKnown = (account: Account): boolean =>
    typeof account.replay?.cash === 'string' || (account.paper !== undefined && account.paper !== null)

  /** 台账里记的杠杆与模式；没记过、记坏了、比规则允许的大，用规则的默认 / 上限。 */
  function settingOf(account: Account, ref: string): { mode: MarginMode; leverage: number; custom: boolean } {
    const rules = rulesOf(ref)
    const saved = (account.margin ?? []).find((item) => item.instrument === ref)
    const valid =
      saved !== undefined &&
      MARGIN_MODES.includes(saved.mode) &&
      Number.isInteger(saved.leverage) &&
      saved.leverage >= 1
    return valid
      ? { mode: saved.mode, leverage: Math.min(saved.leverage, rules.maxLeverage), custom: true }
      : { mode: rules.defaultMode, leverage: rules.defaultLeverage, custom: false }
  }

  type MarginOverride = { ref: string; mode?: MarginMode; leverage?: number }

  /** 账户里的现货：成本、挂着的买单占的钱、浮盈亏（只算账户币种计价的）。没有现货是 undefined。 */
  function spotHolding(account: Account, dropped: readonly string[]): SpotHoldingIn | undefined {
    const target = venueFor(account)
    const own = (ref: string) => {
      const spec = specKnown(ref)
      return spec && !hasMargin(spec) && spec.quote === account.currency ? spec : undefined
    }
    let cost = ZERO
    let reserved = ZERO
    let unrealized: Dec | null = ZERO
    let any = false
    for (const row of ledger.derive().positions(account.id)) {
      const spec = own(row.instrument)
      if (!spec || row.leg !== 'net' || row.avgPrice === null || dec(row.qty).isZero()) continue
      any = true
      const paid: Dec = dec(row.qty).times(dec(row.avgPrice)).times(dec(spec.contractSize))
      if (paid.gt(0)) cost = cost.plus(paid)
      const { mark } = notionalPrice(target, account, row.instrument)
      const worth = mark === null ? null : dec(row.qty).times(dec(mark)).times(dec(spec.contractSize))
      unrealized = unrealized === null || worth === null ? null : unrealized.plus(worth).minus(paid)
    }
    for (const order of ledger.ordersView(account.id)) {
      const spec = own(order.instrument)
      if (!spec || !isLiveOrder(order) || order.side !== 'buy' || dropped.includes(order.id) || exitLegOf(order))
        continue
      const at = order.price ?? order.stopPrice ?? target?.lastPrice(account, order.instrument) ?? null
      if (at === null) continue
      any = true
      reserved = reserved.plus(dec(order.qty).minus(dec(order.filledQty)).times(dec(at)).times(dec(spec.contractSize)))
    }
    if (!any) return undefined
    return { cost: canon(cost), reserved: canon(reserved), unrealized: unrealized === null ? null : canon(unrealized) }
  }

  /** 一张挂单还没成交的那部分要占的钱，按什么算；fees：带上手续费，挂着的限价单按挂单费，别的按吃单费。 */
  function marginOrder(account: Account, order: Order, fees: boolean): MarginOrderIn {
    const qty = canon(dec(order.qty).minus(dec(order.filledQty)))
    const price = order.price ?? order.stopPrice
    const row = { ref: order.instrument, side: order.side, qty, price }
    const at = price ?? venueFor(account)?.lastPrice(account, order.instrument) ?? null
    if (!fees || at === null) return row
    const role = order.type === 'limit' && order.crossing !== true ? 'maker' : 'taker'
    return { ...row, fee: canon(feeTotal(feeFor(account, specKnown(order.instrument)!, at, qty, order.side, role))) }
  }

  /** 场所还没回报委托终态时，按台账实成量计算冻结和随单出场额度。 */
  function filledByOrder(account: string, instrument: string) {
    const filled = new Map<string, Dec>()
    for (const trade of ledger.queryAll({ kind: 'trades', account, instrument }) as Trade[])
      if (trade.orderId) filled.set(trade.orderId, (filled.get(trade.orderId) ?? ZERO).plus(trade.qty))
    return filled
  }

  /**
   * 把账户现在的仓位、挂单、最新价、余额整理成保证金计算的输入。
   * 括号单与保护单的出场单（量受持仓约束的反向单）不占保证金，这里不放进去；extra 里的品种即使没有仓位也带上（下单预估用）。
   */
  function marginInput(
    account: Account,
    options: {
      override?: MarginOverride
      extra?: string
      dropOrder?: string | readonly string[]
      dropOrdersOn?: string
      /** 名义价值按哪个价：不给是显示的那个（notionalPrice），判强平时是 judgedPrice。 */
      priceOf?: (account: Account, ref: string) => { mark: string | null; markSource: MarkSource }
      /** 挂单带上手续费（MarginOrderIn.fee）。 */
      fees?: boolean
      /** 撮合中委托状态在整笔行情结束时回报，补检直接按已入账成交扣除冻结量。 */
      matching?: string
      positionsOnly?: boolean
    } = {},
  ): AccountMarginIn {
    const target = venueFor(account)
    const dropped = [options.dropOrder ?? []].flat()
    const positions = ledger
      .derive()
      .positions(account.id)
      .filter((row) => row.leg === 'net' && row.avgPrice !== null && !dec(row.qty).isZero())
      .filter((row) => hasMargin(specKnown(row.instrument)))
      .map((row) => ({
        ref: row.instrument,
        qty: row.qty,
        entry: row.avgPrice!,
        lossPrice: lossPrice(target, account, row.instrument, row.qty),
      }))
    const filled = options.matching ? filledByOrder(account.id, options.matching) : null
    const orders: MarginOrderIn[] = options.positionsOnly
      ? []
      : ledger
          .ordersView(account.id)
          .filter(
            (order) =>
              isLiveOrder(order) &&
              exitLegOf(order) === null &&
              !(order.closeOnTrigger && !remote(account)) &&
              !dropped.includes(order.id) &&
              order.instrument !== options.dropOrdersOn &&
              hasMargin(specKnown(order.instrument)),
          )
          .flatMap((order) => {
            const actual = filled?.get(order.id)
            if (options.matching && order.marginDeferred && !actual && order.filledQty === '0') return []
            if (actual?.gte(order.qty)) return []
            return marginOrder(account, actual ? { ...order, filledQty: canon(actual) } : order, options.fees === true)
          })
    const refs = new Set([...positions.map((item) => item.ref), ...orders.map((item) => item.ref)])
    if (options.extra) refs.add(options.extra)
    const instruments = new Map<string, MarginInstrumentIn>()
    for (const ref of refs) {
      const spec = specKnown(ref)
      if (!spec || !hasMargin(spec)) continue
      const rules = rulesOf(ref)
      const setting = settingOf(account, ref)
      const override = options.override?.ref === ref ? options.override : undefined
      instruments.set(ref, {
        ref,
        contractSize: spec.contractSize,
        mode: override?.mode ?? setting.mode,
        leverage: override?.leverage ?? setting.leverage,
        brackets: rules.brackets,
        ...(options.priceOf?.(account, ref) ?? notionalPrice(target, account, ref)),
        ...(account.source === 'paper' || account.source === 'replay' ? { closeFee: closeFeeOf(account, spec) } : {}),
      })
    }
    const spot = fundsKnown(account) ? spotHolding(account, dropped) : undefined
    return {
      ...(spot ? { spot } : {}),
      balance: fundsKnown(account) ? (ledger.derive().summary(account.id)?.balance ?? null) : null,
      instruments,
      positions,
      orders,
    }
  }

  /** 反手即使不多押也可能要多付手续费。其余委托用 1 当价、1 倍杠杆，只比冻结量。 */
  function increases(input: AccountMarginIn, order: MarginOrderIn): boolean {
    const instrument = input.instruments.get(order.ref)
    if (!instrument) return false
    const held = input.positions
      .filter((item) => item.ref === order.ref)
      .reduce((sum, item) => sum.plus(dec(item.qty)), ZERO)
    if (!held.isZero() && held.gt(0) === (order.side === 'sell') && dec(order.qty).gt(held.abs())) return true
    const flat = { ...instrument, mark: '1', leverage: 1 }
    const unit = ({ ref, side, qty }: MarginOrderIn): MarginOrderIn => ({ ref, side, qty, price: '1' })
    // 无价市价单还没有冻结保证金，不能拿它的数量抵掉反向委托的新增额度。
    const resting = input.orders
      .filter((item) => item.ref === order.ref && (item.price !== null || instrument.mark !== null))
      .map(unit)
    return dec(orderReserveOf(flat, canon(held), [...resting, unit(order)])!).gt(
      dec(orderReserveOf(flat, canon(held), resting)!),
    )
  }

  const shortMoney = (value: Dec): string => value.decimalPlaces(2, D.ROUND_HALF_EVEN).toFixed()
  const modeText = (mode: MarginMode) =>
    mode === 'cross'
      ? /*i18n*/ { id: 'execution.margin.cross', message: '全仓' }
      : /*i18n*/ { id: 'execution.margin.isolated', message: '逐仓' }

  /**
   * 模拟盘买现货、股票要有钱（#1108）：可用资金 = 记的余额（入金 + 已实现盈亏 − 费用）减去持仓占的成本与还挂着的买单占的钱；
   * 一张买单要的钱 = 成交额 + 佣金（算上下限）。没有价的市价单先放行。
   */
  function paperCashBlock(
    account: Account,
    spec: InstrumentSpec,
    order: { side: Side; qty: string; price: string | null },
    options: { dropOrder?: string } = {},
  ): GatewayResult | null {
    const meta = account.paper
    if (!meta) return null
    const price = order.price ?? venueFor(account)?.lastPrice(account, spec.ref) ?? null
    if (price === null) return null
    const available = paperAvailable(account, options.dropOrder)
    // 预检照 TSP create_order（#3044）：成交额按比例滑点往不利方向放大，再加佣金（含每笔最低）与过户费；限价单按限价成交、不加滑点
    const { need } = buyCashNeed(dec(order.qty).times(dec(spec.contractSize)), dec(price), {
      // 限价也可能一挂就成（吃单）：资金按吃单费率预检，不会少算
      ...paperRatesFor(meta, spec.kind, 'taker'),
      slippageBps: order.price === null ? (meta.slippageBps ?? '0') : '0',
    })
    if (need.lte(available)) return null
    return reject(
      'margin',
      /*i18n*/ {
        id: 'execution.paper.insufficientCash',
        message: '资金不够：这张单要 {need} {currency}（含佣金），可用资金只有 {available} {currency}',
        values: { need: shortMoney(need), currency: account.currency, available: shortMoney(available) },
      },
    )
  }

  /** 模拟盘的可用资金：记的余额减去持仓占的成本与还挂着的买单占的钱（dropOrder 那张不算，它自己要成交）。 */
  function paperAvailable(account: Account, dropOrder?: string | readonly string[]): Dec {
    const dropped = new Set(dropOrder === undefined ? [] : typeof dropOrder === 'string' ? [dropOrder] : dropOrder)
    const held = ledger
      .derive()
      .positions(account.id)
      .filter(
        (row) =>
          row.leg === 'net' && row.avgPrice !== null && dec(row.qty).gt(0) && !hasMargin(specKnown(row.instrument)),
      )
      .reduce((sum, row) => sum.plus(dec(row.qty).times(dec(row.avgPrice!))), ZERO)
    const resting = ordersOf(account.id)
      .filter(
        (item) =>
          isLiveOrder(item) &&
          item.side === 'buy' &&
          !dropped.has(item.id) &&
          exitLegOf(item) === null &&
          // 永续的买单只冻结保证金，算在下面的 available 里
          !hasMargin(specKnown(item.instrument)),
      )
      .reduce((sum, item) => {
        const at = item.price ?? venueFor(account)?.lastPrice(account, item.instrument) ?? null
        return at === null ? sum : sum.plus(dec(canon(dec(item.qty).minus(dec(item.filledQty)))).times(dec(at)))
      }, ZERO)
    const cash = dec(ledger.derive().summary(account.id)?.balance ?? '0')
      .minus(held)
      .minus(resting)
    // 永续押着的保证金、浮亏不能拿去买现货；浮盈也还不是现金
    const { available, isolatedMargin } = accountMargin(marginInput(account, { dropOrder: [...dropped] }))
    const unlocked = crossCash(cash, isolatedMargin!)!
    return available === null ? unlocked : D.min(unlocked, dec(available))
  }

  function marginBlock(
    account: Account,
    spec: InstrumentSpec,
    order: { side: Side; qty: string; price: string | null; limit?: boolean },
    options: { dropOrder?: string; dropOrdersOn?: string } = {},
  ): GatewayResult | null {
    if (deps.copy) return null
    if (account.paper && !hasMargin(spec))
      return order.side === 'buy' ? paperCashBlock(account, spec, order, options) : null
    if (!hasMargin(spec) || !fundsKnown(account)) return null
    const before = marginInput(account, { extra: spec.ref, fees: true, ...options })
    const incoming: MarginOrderIn = { ref: spec.ref, side: order.side, qty: order.qty, price: order.price }
    if (!increases(before, incoming)) return null
    const local = account.paper ? paperMade : venue
    const at = order.price ?? local?.lastPrice(account, spec.ref)
    if (at && local) {
      const role = order.limit ? local.limitRole(account.id, spec.ref, order.side, dec(at)) : 'taker'
      incoming.fee = canon(feeTotal(feeFor(account, spec, at, order.qty, order.side, role)))
    }
    return checkMargin(account, spec, before, incoming)
  }

  function checkMargin(account: Account, spec: InstrumentSpec, before: AccountMarginIn, incoming: MarginOrderIn) {
    const start = accountMargin(before)
    const end = accountMargin({ ...before, orders: [...before.orders, incoming] })
    if (start.available === null || end.available === null) {
      const missing = [...new Set([...start.missingPrice, ...end.missingPrice])]
      return reject(
        'margin',
        /*i18n*/ {
          id: 'execution.margin.noLastPrice',
          message: '{refs} 还没有最新价，算不出这张单要押多少保证金：等回放走出一笔成交，或者给限价',
          values: { refs: missing.length > 0 ? missing.join(', ') : spec.ref },
        },
      )
    }
    if (dec(end.available).gte(0) || dec(end.available).gte(start.available)) return null
    const setting = settingOf(account, spec.ref)
    const need = dec(start.available).minus(dec(end.available))
    return reject(
      'margin',
      /*i18n*/ {
        id: 'execution.margin.insufficient',
        message:
          '保证金不够：这张单要多押 {need} {currency}，可用保证金只有 {available} {currency}（{mode} {leverage}x）',
        values: {
          need: shortMoney(need),
          currency: account.currency,
          available: shortMoney(dec(start.available)),
          mode: modeText(setting.mode),
          leverage: setting.leverage,
        },
      },
    )
  }

  /**
   * 市价单下单时还没有最新价（回放刚开、没走出第一笔成交）：保证金没法预检，不拒单，
   * 在委托上记下还要补检。只对会加仓的单、记了资金的永续账户。
   */
  function marginDeferred(prepared: Prepared, side: Side): boolean {
    const { account, spec, venue: target } = prepared
    if (!hasMargin(spec) || !fundsKnown(account)) return false
    if (prepared.price !== null || prepared.stopPrice !== null) return false
    if (target.lastPrice(account, spec.ref) !== null) return false
    const before = marginInput(account, { extra: spec.ref })
    return increases(before, { ref: spec.ref, side, qty: prepared.qty, price: null })
  }

  /** 校验一张准备好的单的保证金（下单、待确认、dry-run 共用）。 */
  const marginBlockFor = (prepared: Prepared, side: Side, qty = prepared.qty): GatewayResult | null =>
    prepared.closeOnTrigger && !remote(prepared.account) && hasMargin(prepared.spec)
      ? null
      : marginBlock(prepared.account, prepared.spec, {
          side,
          qty,
          price: prepared.price ?? prepared.stopPrice ?? null,
          limit: prepared.price !== null && prepared.stopPrice === null,
        })

  /** 强平价按价位往近的一侧取整（多头向上、空头向下，偏保守）。 */
  function roundLiquidation(price: string | null, tickSize: string, qty: string): string | null {
    if (price === null) return null
    const tick = dec(tickSize)
    if (!tick.gt(0)) return price
    const mode = dec(qty).gt(0) ? D.ROUND_CEIL : D.ROUND_FLOOR
    return canon(dec(price).div(tick).integerValue(mode).times(tick))
  }

  function marginViewOf(row: PositionMarginOut, spec: InstrumentSpec): PositionMarginView {
    const liquidationPrice = roundLiquidation(row.liquidationPrice, spec.tickSize, row.qty)
    return {
      mode: row.mode,
      leverage: row.leverage,
      markSource: row.markSource,
      ...liquidationDistance({
        long: dec(row.qty).gt(0),
        mark: row.mark,
        // 比的是没取整的：权益够不够维持保证金由 accountMargin 定，取整过的价只用来显示
        liquidationPrice: row.liquidationPrice,
        reached: row.liquidationReason === 'reached',
      }),
      notional: row.notional,
      initialMargin: row.initialMargin,
      maintenanceMargin: row.maintenanceMargin,
      liquidationPrice,
      liquidationReason: row.liquidationReason,
      marginRatio: row.marginRatio,
      crossPeers: row.crossPeers,
    }
  }

  // ---- 改杠杆、改保证金模式 ----

  /**
   * 校验并（apply 为真时）执行一次改杠杆 / 改保证金模式。锁和调用方在外面查。规则（币安等交易所通行的做法，待核对原文）：
   * - 有持仓或挂单时不能切换保证金模式；
   * - 降低杠杆会多占保证金：可用保证金不够就拒；提高杠杆在逐仓下可能让当前价已经越过强平价，也拒；
   * - 杠杆是 1 到规则允许的最大倍数的整数。
   */
  function changeMargin(change: MarginChange, apply: boolean): GatewayResult {
    if (!isRecord(change))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.requestNotObject', message: '请求不是对象' })
    const halted = stoppedFor(change.account)
    if (halted) return halted
    const account = accountOf(change.account)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    if (account.archivedAt !== null)
      return reject(
        'account',
        /*i18n*/ { id: 'execution.account.archived', message: '账户「{name}」已归档', values: { name: account.name } },
      )
    const target = venueFor(account)
    if (!target)
      return reject(
        'venue',
        /*i18n*/ {
          id: 'execution.margin.noVenue',
          message: '账户「{name}」没有场所，没有杠杆和保证金模式可改',
          values: { name: account.name },
        },
      )
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    if (typeof change.instrument !== 'string' || change.instrument.length === 0 || change.instrument.length > 64)
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noInstrument', message: '缺品种' })
    const spec = ensureSpec(change.instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: change.instrument },
        },
      )
    if (!hasMargin(spec))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.margin.notPerp',
          message: '{ref} 不是 U 本位永续合约，没有杠杆和保证金模式',
          values: { ref: spec.ref },
        },
      )
    const rules = rulesOf(spec.ref)
    const current = settingOf(account, spec.ref)
    let next: { mode: MarginMode; leverage: number }
    if (change.kind === 'leverage') {
      const leverage = change.leverage
      if (typeof leverage !== 'number' || !Number.isInteger(leverage) || leverage < 1 || leverage > rules.maxLeverage)
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.margin.badLeverage',
            message: '杠杆是 1 到 {maxLeverage} 的整数',
            values: { maxLeverage: rules.maxLeverage },
          },
        )
      next = { mode: current.mode, leverage }
    } else if (change.kind === 'mode') {
      if (!MARGIN_MODES.includes(change.mode))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.margin.badMode',
            message: '保证金模式是 {list}',
            values: { list: MARGIN_MODES.join(', ') },
          },
        )
      next = { mode: change.mode, leverage: current.leverage }
    } else return reject('invalid', /*i18n*/ { id: 'execution.margin.badKind', message: 'kind 是 leverage 或 mode' })
    if (next.mode === current.mode && next.leverage === current.leverage)
      return {
        ok: true,
        message: /*i18n*/ {
          id: 'execution.margin.already',
          message: '已经是{mode} {leverage}x',
          values: { mode: modeText(current.mode), leverage: current.leverage },
        },
      }

    const held = dec(netQty(account.id, spec.ref))
    const resting = ordersOf(account.id).filter((order) => isLiveOrder(order) && order.instrument === spec.ref)
    if (next.mode !== current.mode && (!held.isZero() || resting.length > 0))
      return reject(
        'position',
        held.isZero()
          ? /*i18n*/ {
              id: 'execution.margin.switchBlockedOrders',
              message: '{ref} 有 {orders} 张挂单，不能切换保证金模式：先平仓、撤掉挂单',
              values: { ref: spec.ref, orders: resting.length },
            }
          : resting.length === 0
            ? /*i18n*/ {
                id: 'execution.margin.switchBlockedPosition',
                message: '{ref} 有仓位 {held}，不能切换保证金模式：先平仓、撤掉挂单',
                values: { ref: spec.ref, held: canon(held) },
              }
            : /*i18n*/ {
                id: 'execution.margin.switchBlockedBoth',
                message: '{ref} 有仓位 {held} 和 {orders} 张挂单，不能切换保证金模式：先平仓、撤掉挂单',
                values: { ref: spec.ref, held: canon(held), orders: resting.length },
              },
      )

    // 有仓位或挂单、又记过资金：按新杠杆重算，变差到可用保证金为负就拒
    if (next.leverage !== current.leverage && fundsKnown(account) && (!held.isZero() || resting.length > 0)) {
      const input = marginInput(account, { extra: spec.ref })
      const start = accountMargin(input)
      const end = accountMargin(
        marginInput(account, { extra: spec.ref, override: { ref: spec.ref, leverage: next.leverage } }),
      )
      if (start.available === null || end.available === null)
        return reject(
          'margin',
          /*i18n*/ {
            id: 'execution.margin.noLastPriceForLeverage',
            message: '{refs} 还没有最新价，算不出改杠杆后要押多少保证金',
            values: { refs: [...new Set([...start.missingPrice, ...end.missingPrice])].join(', ') || spec.ref },
          },
        )
      if (dec(end.available).lt(0) && dec(end.available).lt(dec(start.available)))
        return reject(
          'margin',
          /*i18n*/ {
            id: 'execution.margin.leverageInsufficient',
            message: '保证金不够：改成 {leverage}x 要多押 {need} {currency}，可用保证金只有 {available} {currency}',
            values: {
              leverage: next.leverage,
              need: shortMoney(dec(start.available).minus(dec(end.available))),
              currency: account.currency,
              available: shortMoney(dec(start.available)),
            },
          },
        )
      const row = end.positions.find((item) => item.ref === spec.ref)
      if (row?.mode === 'isolated' && row.mark !== null && row.liquidationPrice !== null) {
        const breached = dec(row.qty).gt(0)
          ? dec(row.mark).lte(dec(row.liquidationPrice))
          : dec(row.mark).gte(dec(row.liquidationPrice))
        if (breached)
          return reject(
            'margin',
            /*i18n*/ {
              id: 'execution.margin.liquidationCrossed',
              message: '改成 {leverage}x 后逐仓保证金撑不住：预估强平价 {liquidation} 已经被最新价 {mark} 越过',
              values: {
                leverage: next.leverage,
                liquidation: roundLiquidation(row.liquidationPrice, spec.tickSize, row.qty) ?? '',
                mark: row.mark,
              },
            },
          )
      }
    }
    if (!apply) return { ok: true }
    const written = write({
      type: 'account.update',
      account: account.id,
      patch: { margin: { instrument: spec.ref, mode: next.mode, leverage: next.leverage } },
    })
    if (!written.ok) return reject('ledger', written.message)
    if (!held.isZero() && next.mode === 'isolated') rejudge(account.id)
    bump()
    log.info(
      'execution',
      `${account.name} ${spec.ref} ${next.mode !== current.mode ? `保证金模式改成${messageText(modeText(next.mode))}` : `杠杆改成 ${next.leverage}x`}`,
    )
    return {
      ok: true,
      message: /*i18n*/ {
        id: 'execution.margin.changed',
        message: '{ref}：{mode} {leverage}x',
        values: { ref: spec.ref, mode: modeText(next.mode), leverage: next.leverage },
      },
    }
  }

  /** 改杠杆。by 是 'ui'（人在界面上点的）或 'accepted'（Agent 提交、人接受了的）。 */
  function setLeverage(accountId: string, instrument: string, leverage: number, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const change: MarginChange = { kind: 'leverage', account: accountId, instrument, leverage }
    const gated = lockGate(marginExposure(change))
    if (gated) return gated
    return changeMargin(change, true)
  }

  /** 改保证金模式（全仓 / 逐仓）：有持仓或挂单时拒。 */
  function setMarginMode(accountId: string, instrument: string, mode: MarginMode, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const change: MarginChange = { kind: 'mode', account: accountId, instrument, mode }
    const gated = lockGate(marginExposure(change))
    if (gated) return gated
    return changeMargin(change, true)
  }

  /** 改杠杆 / 保证金模式对敞口的影响（锁着时放不放行）：账户、品种认不得算不出，返回 null（按增加处理）。 */
  function marginExposure(change: MarginChange): RiskChange | null {
    if (!isRecord(change)) return null
    const account = accountOf(change.account)
    if (!account || typeof change.instrument !== 'string') return null
    const current = settingOf(account, change.instrument)
    return change.kind === 'leverage'
      ? classifyMargin(current, { kind: 'leverage', leverage: change.leverage })
      : change.kind === 'mode'
        ? classifyMargin(current, { kind: 'mode', mode: change.mode })
        : null
  }

  // ---- 校验 ----

  function priceOf(value: unknown, field: string, spec: InstrumentSpec): string | GatewayResult {
    const price = normalize(value)
    if (price === null || !parseDec(price)!.gt(0))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badDecimal',
          message: '{field} 要是大于 0 的十进制字符串',
          values: { field },
        },
      )
    if (!isMultiple(parseDec(price)!, parseDec(spec.tickSize)!))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badTick',
          message: '{field} {price} 不是最小价位 {tickSize} 的整数倍',
          values: { field, price, tickSize: spec.tickSize },
        },
      )
    return price
  }

  /** 止盈止损的触发价类型：不给或 last 是默认（null，不落字段）；场所没有的类型拒。 */
  function triggerOf(target: Venue, value: unknown, field: string): TriggerPxType | null | GatewayResult {
    if (value === undefined || value === null || value === 'last') return null
    if (
      !TRIGGER_PX_TYPES.includes(value as TriggerPxType) ||
      !(target.triggerPxTypes ?? ['last']).includes(value as TriggerPxType)
    )
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.triggerPxType',
          message: '这个账户的场所的 {field} 触发价不能选 {type}',
          values: { field, type: String(value as TriggerPxType) },
        },
      )
    return value as TriggerPxType
  }
  function autoAllowed(target: Venue, auto: unknown, stop: unknown, trigger: unknown, account: Account) {
    if (auto === undefined || auto === null) return null
    if (!validAutoStop(auto) || typeof stop !== 'string' || !stop.trim())
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.auto.invalid', message: '请填止损和正距离，保本偏移须小于浮盈门槛' },
      )
    if (account.positionMode === 'hedge')
      return reject('position', /*i18n*/ { id: 'execution.auto.hedge', message: '双向持仓不支持自动止损' })
    if (target.source === 'paper' || target.source === 'replay') return null
    if (trigger === 'index')
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.auto.index', message: '自动止损只支持最新价或标记价，不能用指数价' },
      )
    if (account.external?.provider === 'okx' && target.onPrice) return null
    return reject('venue', /*i18n*/ { id: 'execution.auto.unavailable', message: '这个场所不支持自动止损' })
  }
  /** trailFrom：给已有仓位开规则时的起点；挂单上的腿不给，等成交后按均价起算。 */
  function autoPatch(old: Order, auto: AutoStop | null | undefined, trailFrom?: ExitMark['trailFrom']) {
    if (!old.exit || old.exit.leg !== 'stopLoss' || auto === undefined) return {}
    const { leg, protection, watchMode } = old.exit
    const exit: ExitMark = {
      leg,
      protection,
      ...(watchMode ? { watchMode } : {}),
      ...(auto ? { auto } : {}),
      ...(auto && trailFrom ? { trailFrom } : {}),
    }
    return { exit }
  }
  function saveAuto(order: Order, auto: AutoStop | null, trailFrom?: ExitMark['trailFrom']): GatewayResult {
    const result = write({
      type: 'order.update',
      updates: [{ id: order.id, patch: autoPatch(order, auto, trailFrom) }],
    })
    const flight = moving.get(order.id)
    if (result.ok && flight) flight.obsolete = true
    return result.ok ? { ok: true, id: order.id } : reject('ledger', result.message)
  }

  function exemptions(account: Account, spec: InstrumentSpec, clearing: boolean, reduceOnly: boolean) {
    if (clearing) return restingOn(account, spec.ref)
    if (reduceOnly && !stopsFreezeBalance(account, spec))
      return new Set(guardsOf(account.id, spec.ref).map((order) => order.id))
    return undefined
  }

  /** 把请求校验成可以下的单；不写任何东西。 */
  /** clearing：平仓单，这个品种挂着的单检查通过以后都会先撤掉，不占额度。 */
  function prepare(request: unknown, clearing = false, engine?: EngineCall): Prepared | GatewayResult {
    if (!isRecord(request))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.orderRequestNotObject', message: '下单请求不是对象' })
    const account = accountOf(request.account)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    if (account.archivedAt !== null)
      return reject(
        'account',
        /*i18n*/ { id: 'execution.account.archived', message: '账户「{name}」已归档', values: { name: account.name } },
      )
    const target = venueFor(account)
    if (!target)
      return reject(
        'venue',
        account.source === 'manual'
          ? /*i18n*/ {
              id: 'execution.venue.manualCannotTrade',
              message: '账户「{name}」是手工账户，只记已经发生的事，不能下单',
              values: { name: account.name },
            }
          : account.source === 'import'
            ? /*i18n*/ {
                id: 'execution.venue.importCannotTrade',
                message: '账户「{name}」是导入账户，只记已经发生的事，不能下单',
                values: { name: account.name },
              }
            : /*i18n*/ {
                id: 'execution.venue.sourceNoVenue',
                message: '{source} 账户还没有接场所',
                values: { source: account.source },
              },
      )
    if (request.venue !== undefined && request.venue !== target.id)
      return reject(
        'venue',
        /*i18n*/ {
          id: 'execution.venue.wrongVenue',
          message: '账户「{name}」（{source}）只能用 {id} 场所，不能用 {venue}',
          values: {
            name: account.name,
            source: account.source,
            id: target.id,
            venue: typeof request.venue === 'string' ? request.venue : '?',
          },
        },
      )
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)

    if (typeof request.instrument !== 'string' || request.instrument.length === 0 || request.instrument.length > 64)
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noInstrument', message: '缺品种' })
    const spec = specOn(account, request.instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: request.instrument },
        },
      )
    // 交易所账户的标记价要先订上才有（风控、市价单的敞口估算用）：问到哪个品种就让场所去订（回放账户有自己的行情，不用）
    if (target.source !== 'replay') target.watch(account, spec.ref)
    if (request.side !== 'buy' && request.side !== 'sell')
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.badSide', message: 'side 是 buy 或 sell' })
    const type = request.type as OrderType
    if (!['market', 'limit', 'stop', 'stop_limit'].includes(type))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.badType', message: 'type 不合法' })

    const qty = normalize(request.qty)
    if (qty === null || !parseDec(qty)!.gt(0))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.badQty', message: 'qty 要是大于 0 的十进制字符串' })

    const blank = (value: unknown) => value === undefined || value === null
    let price: string | null = null
    let stopPrice: string | null = null
    if (type === 'limit' || type === 'stop_limit') {
      let limit = request.price
      const method = (request as OrderRequest).slice
      if (target.id === 'okx' && (method?.kind === 'pullback' || method?.kind === 'close_chase')) {
        const quote = arrivalFor(target, account, spec.ref, target.now(account) ?? wallNow())
        const best = request.side === 'buy' ? quote?.bid : quote?.ask
        if (!best || !parseDec(method.offset)?.gte(0) || !dec(spec.tickSize).gt(0)) return badSlice()
        limit = canon(followPrice(method, request.side, dec(best), dec(spec.tickSize)))
      }
      const checked = priceOf(limit, 'price', spec)
      if (typeof checked !== 'string') return checked
      price = checked
    } else if (!blank(request.price))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.noLimitPrice', message: '{type} 单没有限价', values: { type } },
      )
    if (type === 'stop' || type === 'stop_limit') {
      const checked = priceOf(request.stopPrice, 'stopPrice', spec)
      if (typeof checked !== 'string') return checked
      stopPrice = checked
    } else if (!blank(request.stopPrice))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.noTriggerPrice', message: '{type} 单没有触发价', values: { type } },
      )

    let takeProfit: string | null = null
    let stopLoss: string | null = null
    let takeProfitTrigger: TriggerPxType | null = null
    let stopLossTrigger: TriggerPxType | null = null
    const autoError = autoAllowed(target, request.autoStop, request.stopLoss, request.stopLossTrigger, account)
    if (autoError) return autoError
    if (!blank(request.takeProfit) || !blank(request.stopLoss)) {
      const tpType = triggerOf(target, request.takeProfitTrigger, 'takeProfit')
      if (typeof tpType === 'object' && tpType !== null) return tpType
      const slType = triggerOf(target, request.stopLossTrigger, 'stopLoss')
      if (typeof slType === 'object' && slType !== null) return slType
      takeProfitTrigger = blank(request.takeProfit) ? null : (tpType as TriggerPxType | null)
      stopLossTrigger = blank(request.stopLoss) ? null : (slType as TriggerPxType | null)
      if (!blank(request.takeProfit)) {
        const checked = priceOf(request.takeProfit, 'takeProfit', spec)
        if (typeof checked !== 'string') return checked
        takeProfit = checked
      }
      if (!blank(request.stopLoss)) {
        const checked = priceOf(request.stopLoss, 'stopLoss', spec)
        if (typeof checked !== 'string') return checked
        stopLoss = checked
      }
      // 参照价：限价单用限价，止损单用触发价，市价单用最新价（还没有就只检查大于 0）。
      const reference = price ?? stopPrice ?? target.lastPrice(account, request.instrument)
      if (reference !== null) {
        const ref = dec(reference)
        const buy = request.side === 'buy'
        if (takeProfit !== null && (buy ? !dec(takeProfit).gt(ref) : !dec(takeProfit).lt(ref)))
          return reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.invalid.takeProfitSide',
              message: '止盈价要{direction}入场价 {reference}',
              values: { direction: buy ? DIR_ABOVE : DIR_BELOW, reference },
            },
          )
        if (stopLoss !== null && (buy ? !dec(stopLoss).lt(ref) : !dec(stopLoss).gt(ref)))
          return reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.invalid.stopLossSide',
              message: '止损价要{direction}入场价 {reference}',
              values: { direction: buy ? DIR_BELOW : DIR_ABOVE, reference },
            },
          )
      }
    }

    // 有效期（#407 第 7 条）：不给是 GTC；只认账户绑的场所支持的几种；市价单没有有效期（交易所按立即成交处理）
    const tifRaw = request.tif
    if (tifRaw !== undefined && !TIFS.includes(tifRaw as Tif))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badTif',
          message: 'tif 是 GTC、DAY、IOC、FOK、post_only、at_open（次日开盘）或 at_close（今日收盘）',
        },
      )
    const tif: Tif = (tifRaw as Tif | undefined) ?? 'GTC'
    if (tif !== 'GTC') {
      const supported = target.tifs ?? ['GTC']
      if (!supported.includes(tif))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.tifUnsupported',
            message: '账户「{name}」的场所不支持有效期 {tif}，只支持 {supported}',
            values: { name: account.name, tif, supported: supported.join(' / ') },
          },
        )
      // 止损限价也不收：OKX 的条件单（algo）没有有效期入参，收了会静默按 GTC 下（#1757 独立审 B1）。
      // 次日开盘、今日收盘（#3044）反过来只收市价单，由场所的 validate 判
      // DAY（ATAS #843）可以用在挂单上（limit / stop / stop_limit），只拒市价单；
      // IOC / FOK / post_only 仍只限限价单（#1757 独立审 B1）；次日开盘、今日收盘（#3044）只限市价单，由场所 validate 判
      if (tif === 'DAY') {
        if (type === 'market')
          return reject(
            'invalid',
            /*i18n*/ { id: 'execution.invalid.dayNeedsResting', message: '市价单不能选 DAY 有效期' },
          )
      } else if (!isAuctionTif(tif) && (type === 'market' || type === 'stop' || type === 'stop_limit'))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.tifNeedsLimit',
            message: '{type} 单没有有效期，只有限价单可以选',
            values: { type },
          },
        )
    }
    const checked = rules.submit(
      account.source === 'paper' &&
        engine?.paperStrategy &&
        engine.protection &&
        engine.reduceOnly &&
        request.reduceOnly === true
        ? 'protection'
        : 'place',
      { account, target, spec },
      { instrument: spec.ref, side: request.side, type, qty, price, stopPrice },
      {
        tif,
        withBracket: Boolean(takeProfit || stopLoss),
        reduceOnly: request.reduceOnly === true,
        exempt: exemptions(account, spec, clearing, request.reduceOnly === true),
      },
    )
    if (!checked.ok) return checked

    let ocoGroupId: string | null = null
    if (!blank(request.ocoGroupId)) {
      if (
        typeof request.ocoGroupId !== 'string' ||
        request.ocoGroupId.trim().length === 0 ||
        request.ocoGroupId.length > 64
      )
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.badOcoGroupId', message: 'ocoGroupId 要是不超过 64 字的非空字符串' },
        )
      ocoGroupId = request.ocoGroupId.trim()
    }
    if (request.closeOnTrigger !== undefined && typeof request.closeOnTrigger !== 'boolean')
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badCloseOnTrigger', message: 'closeOnTrigger 是 true 或 false' },
      )
    const closeOnTrigger = request.closeOnTrigger === true
    if (closeOnTrigger && type === 'market')
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.closeOnTriggerNeedsResting',
          message: '触发即平仓（closeOnTrigger）只能用于限价单或条件单，不能用于市价单',
        },
      )

    if (request.comment !== undefined && (typeof request.comment !== 'string' || request.comment.length > MAX_COMMENT))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.commentTooLong',
          message: 'comment 不超过 {MAX_COMMENT} 字',
          values: { MAX_COMMENT },
        },
      )

    return {
      checked: checked.value,
      account,
      venue: target,
      spec,
      tif,
      qty,
      price,
      stopPrice,
      takeProfit,
      stopLoss,
      takeProfitTrigger,
      stopLossTrigger,
      ...(validAutoStop(request.autoStop) ? { autoStop: request.autoStop } : {}),
      ocoGroupId,
      closeOnTrigger,
      comment: typeof request.comment === 'string' ? request.comment : '',
    }
  }

  // ---- 写台账 ----

  /** 模拟盘的费用（#1108）：佣金（有下限）、印花税（只卖出）、过户费，三项分开记，台账里各是一条。 */
  function paperFees(
    meta: PaperMeta,
    account: Account,
    spec: InstrumentSpec,
    side: Side,
    price: string,
    qty: string,
    role: 'maker' | 'taker',
  ): Fee[] {
    return paperFeeItems(paperRatesFor(meta, spec.kind, role), side, dec(price).times(dec(qty))).flatMap(
      ([kind, amount]) => (amount.gt(0) ? [{ kind, amount: canon(amount), currency: account.currency }] : []),
    )
  }

  function feeFor(
    account: Account,
    spec: InstrumentSpec,
    price: string,
    qty: string,
    side: Side,
    role: 'maker' | 'taker',
  ) {
    if (account.paper) return paperFees(account.paper, account, spec, side, price, qty, role)
    const rule = commissions.get(account.id)
    if (!rule) return []
    const amount = dec(price)
      .times(dec(qty))
      .times(dec(spec.contractSize))
      .times(rule.rate)
      .plus(dec(qty).times(rule.perUnit))
    return amount.gt(0) ? [{ kind: 'commission' as const, amount: canon(amount), currency: account.currency }] : []
  }

  /** 平掉一份仓位的吃单手续费率（feeFor 的同一套费率），给强平线用。 */
  function closeFeeOf(account: Account, spec: InstrumentSpec): CloseFee {
    if (account.paper) {
      const rates = paperRatesFor(account.paper, spec.kind, 'taker')
      return { rate: canon(dec(rates.commissionRate).plus(dec(rates.transferRate))), perUnit: '0' }
    }
    const rule = commissions.get(account.id)
    return { rate: canon(rule?.rate ?? ZERO), perUnit: canon(rule?.perUnit ?? ZERO) }
  }

  const heldRow = (accountId: string, instrument: string) =>
    ledger
      .derive()
      .positions(accountId)
      .find((row) => row.instrument === instrument && row.leg === 'net' && !dec(row.qty).isZero())

  /** 这一笔成交平掉了哪一段永续仓位；没有平仓是 null。allowance 先不管，由调用的地方给。 */
  function closingOf(
    account: Account,
    fill: Pick<VenueFill, 'instrument' | 'side' | 'qty' | 'price' | 'liquidity'>,
  ): PartClose | null {
    const spec = ensureSpec(fill.instrument)
    const held = spec && hasMargin(spec) ? heldRow(account.id, fill.instrument) : undefined
    if (!spec || !held || dec(held.qty).gt(0) !== (fill.side === 'sell')) return null
    const qty = D.min(dec(fill.qty), dec(held.qty).abs())
    return {
      long: dec(held.qty).gt(0),
      qty,
      cost: closedCost(held.lots, qty),
      contractSize: dec(spec.contractSize),
      tickSize: dec(spec.tickSize),
      price: dec(fill.price),
      allowance: ZERO,
      fee: (price) => feeTotal(feeFor(account, spec, canon(price), canon(qty), fill.side, fill.liquidity)),
    }
  }

  const feeTotal = (fees: Fee[]) => fees.reduce((sum, item) => sum.plus(item.amount), ZERO)

  /** 校验和落盘共用一份成交明细。反手同价只收一次，破产价拆行则各按自己的价量计费。 */
  function tradeRow(account: Account, fill: VenueFill, execId: string) {
    const fees: Fee[] = feeFor(account, specKnown(fill.instrument)!, fill.price, fill.qty, fill.side, fill.liquidity)
    if (fill.liquidationFee && dec(fill.liquidationFee).gt(0))
      fees.push({ kind: 'liquidation', amount: fill.liquidationFee, currency: account.currency })
    return {
      instrument: fill.instrument,
      side: fill.side,
      qty: fill.qty,
      price: fill.price,
      time: fill.time,
      execId,
      orderId: fill.orderId,
      ...(account.positionMode === 'hedge'
        ? {
            positionSide:
              (fill.side === 'buy') !== !!orderOf(fill.orderId)?.reduceOnly ? ('long' as const) : ('short' as const),
          }
        : {}),
      liquidity: fill.liquidity,
      fees,
      ...(fill.pricing ? { pricing: fill.pricing } : {}),
    }
  }
  type TradeRow = TradeInput & { fees: Fee[] }

  /** 核定本机永续的实成量，入账后才让场所分配下一张。委托均价按实际入账成本累计。 */
  function execute(fill: VenueFill) {
    const account = accountOf(fill.accountId)!
    const spec = specKnown(fill.instrument)!
    const execId = `${fill.orderId}:${fill.index}`
    const qty = dec(fill.qty)
    const closing = closingOf(account, fill)
    const opening = qty.minus(closing?.qty ?? ZERO)
    const save = (rows: TradeRow[], cover?: string, reason?: string) => {
      const result = addTrades(account, rows, cover)
      if (!result.ok) throw new Error(messageText(result.message))
      const cost = rows.reduce((sum, row) => sum.plus(dec(row.qty).times(row.price)), ZERO)
      const filled = reason ? closing!.qty : qty
      return { qty: filled, cost, reason }
    }
    const whole = tradeRow(account, fill, execId)
    if (fill.index === 1 && fill.liquidationFee === undefined) {
      const order = ledger.orderById(fill.orderId)!
      if (order.marginDeferred && order.filledQty === '0') {
        const before = marginInput(account, { extra: spec.ref, matching: spec.ref, fees: true })
        const incoming = {
          ref: spec.ref,
          side: fill.side,
          qty: order.qty,
          price: fill.price,
          fee: canon(
            feeTotal(
              order.qty === fill.qty
                ? whole.fees
                : feeFor(account, spec, fill.price, order.qty, fill.side, fill.liquidity),
            ),
          ),
        }
        const blocked = increases(before, incoming) ? checkMargin(account, spec, before, incoming) : null
        if (blocked && !blocked.ok) {
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注
          return { qty: ZERO, cost: ZERO, reason: `成交前补检保证金：${messageText(blocked.message)}` }
        }
      }
    }
    const { mode, leverage } = settingOf(account, fill.instrument)
    if (!closing && mode === 'cross' && !whole.fees.length) return save([whole])
    const view = accountMargin(marginInput(account, { positionsOnly: true }))
    const cash = view.isolatedMargin === null ? null : crossCash(view.marginFunds, view.isolatedMargin)
    const lockable = (money: Dec | null, fee: Dec, releasedCross = ZERO) => {
      if (money === null) return true
      const need = opening.times(fill.price).times(spec.contractSize).div(leverage).plus(fee)
      const free = money.minus(view.crossMargin!).plus(releasedCross)
      // 行情本身造成的浮亏不撤已冻结的单。全仓可用其他仓位的浮盈，逐仓还必须实际锁得住现金。
      const profit = view.positions.reduce(
        (sum, item) =>
          item.mode === 'cross' && !(closing && item.ref === fill.instrument) ? sum.plus(item.unrealized ?? '0') : sum,
        ZERO,
      )
      return (mode !== 'isolated' || money.gte(need)) && free.plus(D.max(profit, ZERO)).gte(need)
    }
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注
    const reason = '成交时账户里已经没有钱开仓了'
    if (!closing) return lockable(cash, feeTotal(whole.fees)) ? save([whole]) : { qty: ZERO, cost: ZERO, reason }
    const row = view.positions.find((item) => item.ref === fill.instrument)!
    const isolated = row.mode === 'isolated'
    const { price, left } = isolated
      ? bookClose({ ...closing, allowance: closing.cost.times(closing.contractSize).div(row.leverage) })
      : { price: closing.price, left: null }
    const closed = {
      ...fill,
      qty: canon(closing.qty),
      price: canon(price),
      ...(fill.liquidationFee && left ? { liquidationFee: canon(D.min(left, dec(fill.liquidationFee))) } : {}),
    }
    let taken = takenBy(closing, price).plus(closed.liquidationFee ?? '0')
    let rows = [
      opening.isZero() && closed.price === fill.price && closed.liquidationFee === fill.liquidationFee
        ? whole
        : tradeRow(account, closed, execId),
    ]
    if (isolated && !price.eq(closing.price) && taken.lt(0)) {
      // 手动或止损平仓也会穿仓。取整到一跳反而赚钱时，和强平单一样分批记账。
      const parts = atCost(heldRow(account.id, fill.instrument)!.lots, closing.qty)
      taken = ZERO
      rows = parts.map((part, index) => {
        const lotPrice = canon(part.price)
        const qty = canon(part.qty)
        const row = tradeRow(account, { ...closed, price: lotPrice, qty }, `${execId}:${index}`)
        taken = taken.plus(feeTotal(row.fees))
        return row
      })
    }
    const peers = view.positions.filter((item) => item !== row && item.mode === 'cross')
    let cover: string | undefined
    if (!isolated && !peers.length && closing.qty.eq(dec(row.qty).abs()) && view.balance !== null) {
      const remaining = crossCash(view.balance, view.isolatedMargin!)!.minus(taken)
      if (remaining.lt(0)) cover = canon(remaining.negated())
    }
    if (opening.isZero()) return save(rows, cover)
    const released = isolated ? dec(row.initialMargin!) : ZERO
    const money = cash && cash.minus(taken).plus(released)
    const split = closed.price !== fill.price
    const opened = split ? tradeRow(account, { ...fill, qty: canon(opening) }, `${execId}:open`) : whole
    // taken 已含平旧仓的手续费。同价整张入账时只再扣差额，避免最低佣金算两次。
    const fee = feeTotal(opened.fees).minus(split ? ZERO : feeTotal(rows[0]!.fees))
    const releasedCross = isolated ? ZERO : dec(row.initialMargin!)
    if (
      ((isolated || whole.fees.length > 0) && !lockable(money, fee, releasedCross)) ||
      (money &&
        peers.every((item) => item.unrealized !== null) &&
        peers.reduce((sum, item) => sum.plus(item.unrealized!), money).lt(fee))
    )
      return save(rows, cover, reason)
    return save(split ? [...rows, opened] : [whole])
  }

  /** 会开永续仓位的挂单：全仓看整个账户（买现货的也占钱），逐仓只看这一个品种。 */
  const openingOrders = (accountId: string, instrument?: string): Order[] =>
    ordersOf(accountId).filter(
      (order) =>
        isLiveOrder(order) &&
        reduceOnlyOf(order) !== true &&
        exitLegOf(order) === null &&
        (instrument === undefined
          ? order.side === 'buy' || hasMargin(specKnown(order.instrument))
          : order.instrument === instrument),
    )

  /**
   * 成交以后（平仓亏了、付了手续费）账户押不起的开仓挂单撤掉，不让它们以后成交成没有保证金的仓位。占多少跟下单时同一份计算
   * （accountMargin 的挂单冻结），再加上各单照实际是挂单还是吃单的手续费。从最早下的那张数起，押得起、或者不多占的都留着，所以先撤最后下的。
   * 浮盈照下单时一样算；浮亏还没真亏掉，不因为它撤单。
   */
  function dropUnbacked(account: Account) {
    const opening = openingOrders(account.id).filter((order) => hasMargin(specKnown(order.instrument)))
    if (opening.length === 0) return
    const { instruments } = marginInput(account)
    const input = { ...marginInput(account, { fees: true, dropOrder: opening.map((order) => order.id) }), instruments }
    const base = accountMargin(input)
    if (base.marginFunds === null || base.reserved === null) return
    const float = base.available === null ? ZERO : dec(base.available).minus(roomOf(base)!)
    const kept = [...input.orders]
    let reserved = dec(base.reserved)
    for (const order of [...opening].sort((one, other) => one.createdAt - other.createdAt)) {
      const row = marginOrder(account, order, true)
      const out = accountMargin({ ...input, orders: [...kept, row] })
      // 还没有价，算不出要占多少：先留着
      if (out.reserved === null) continue
      if (dec(out.reserved).gt(reserved) && roomOf(out)!.plus(D.max(float, ZERO)).lt(0)) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
        cancelOrder(order, '账户里剩下的钱不够这张单的保证金和手续费')
        continue
      }
      kept.push(row)
      reserved = dec(out.reserved)
    }
  }

  /** 不算浮盈亏，押着的都扣掉以后还剩多少；不知道是 null。 */
  const roomOf = (out: AccountMarginOut): Dec | null =>
    out.marginFunds === null || out.reserved === null
      ? null
      : crossCash(out.marginFunds, out.isolatedMargin!)!.minus(out.crossMargin!).minus(out.reserved)

  // 成交可能平光唯一缺价的仓位。重判看剩下各池自己的有效价，不要求这次变动的品种也有价。
  function rejudge(accountId: string, at?: number) {
    if (deps.copy || liquidating.has(accountId) || stoppedFor(accountId)) return
    const account = accountOf(accountId)
    if (!account || (account.source !== 'paper' && account.source !== 'replay')) return
    const time = at ?? venueFor(account)?.now(account)
    // 命令和普通成交仍按当前有效价重判。缺价不等于恢复安全，强平自己的成交不走这里。
    if (account.pendingLiquidations) {
      const pools = poolsOf(judgedInput(account))
      const remaining = account.pendingLiquidations.filter(({ instrument, side }) => {
        const held = heldRow(accountId, instrument)
        if (!held || dec(held.qty).gt(0) !== (side === 'sell')) return false
        const pool = pools.find((item) => item.rows.some((row) => row.ref === instrument))
        return !pool || isDue(pool)
      })
      if (remaining.length !== account.pendingLiquidations.length)
        write({ type: 'account.update', account: accountId, patch: { pendingLiquidations: remaining } })
    }
    if (time == null || !heldRefs(accountId).some((ref) => hasMargin(specKnown(ref)))) return
    liquidation.run(accountId, { time, gap: false }, persist)
  }

  const addTrades = (account: Account, trades: TradeRow[], cover?: string) =>
    write({
      type: 'trade.add',
      account: account.id,
      ...(cover ? { platformCover: cover } : {}),
      trades,
    })

  /** 回报委托终态、风控和撮合进度。本机永续的实成量已在同一事务内逐张入账。 */
  function persist(update: VenueUpdate) {
    if (matching) return persistNow(update)
    transaction(() => persistNow(update))
  }

  function persistNow(update: VenueUpdate) {
    const byAccount = new Map<string, VenueUpdate['fills']>()
    const changed = new Map<string, number>()
    const known = new Map(ordersOf().map((order) => [order.id, order]))
    for (const fill of update.fills) {
      const fills = byAccount.get(fill.accountId)
      if (fills) fills.push(fill)
      else byAccount.set(fill.accountId, [fill])
    }
    for (const [accountId, fills] of byAccount) {
      const account = accountOf(accountId)
      if (!account) continue
      const local = account.source === 'paper' || account.source === 'replay'
      if (!local || !update.tradesRecorded) {
        const result = addTrades(
          account,
          fills.map((fill) => tradeRow(account, fill, `${fill.orderId}:${fill.index}`)),
        )
        if (!result.ok) {
          log.error('execution', `回放成交没能写进台账：${messageText(result.message)}`)
          continue
        }
      }
      const time = Math.max(...fills.map((fill) => fill.time))
      advanceProgress(account, time)
      if (local) changed.set(accountId, time)
    }
    const updates = update.orders.flatMap((change) => {
      const order = known.get(change.orderId)
      if (!order || !isLiveOrder(order)) return []
      const patch = withCleared(change)
      if (update.amended?.includes(order.id) && moving.get(order.id)?.obsolete) delete patch.exit
      return [{ id: order.id, patch }]
    })
    let recorded = true
    if (updates.length > 0) {
      // 只在手动改价生效时暂停同组规则。自动回执和同时提交规则的改单不算。
      for (const { id, patch } of updates) {
        const old = known.get(id)!
        if (
          !old.exit ||
          patch.exit ||
          update.amended?.includes(id) ||
          !(
            (patch.price != null && patch.price !== old.price) ||
            (patch.stopPrice != null && patch.stopPrice !== old.stopPrice)
          )
        )
          continue
        const stop = [...known.values()].find(
          (item) =>
            item.accountId === old.accountId &&
            item.instrument === old.instrument &&
            item.exit?.auto &&
            isLiveOrder(item) &&
            protectionGroup(item) === protectionGroup(old),
        )
        if (!stop?.exit || updates.some((item) => item.id === stop.id && item.patch.exit)) continue
        const exit = { ...stop.exit, watching: true }
        const row = updates.find((item) => item.id === stop.id)
        if (row) row.patch.exit = exit
        else
          updates.push({
            id: stop.id,
            patch: withCleared({
              orderId: stop.id,
              state: stop.state,
              filledQty: stop.filledQty,
              avgPrice: stop.avgPrice,
              endedAt: null,
              exit,
            }),
          })
        const flight = moving.get(stop.id)
        if (flight) flight.obsolete = true
      }
      const result = write({ type: 'order.update', updates })
      recorded = result.ok
      // 触发、缩量也会影响后面的撮合：进度跟着一起写，接回来不会拿触发过的单再吃触发以前的行情
      const moved = new Set(updates.map(({ id }) => known.get(id)!.accountId))
      for (const accountId of moved) {
        const account = accountOf(accountId)
        if (account && !byAccount.has(accountId)) advanceProgress(account, null)
      }
      if (!result.ok) log.error('execution', `场所的委托状态没能写进台账：${messageText(result.message)}`)
      else {
        reconcileAmendments()
        for (const { id, patch } of updates) {
          const before = known.get(id)!
          if (patch.exchangeOrderId && before.slice && !before.exchangeOrderId) {
            const account = accountOf(before.accountId)
            if (account?.external?.provider === 'okx') claimSlice(account, id)
          }
          if (patch.state !== 'canceled' && patch.state !== 'expired') continue
          const accountId = known.get(id)!.accountId
          if (!changed.has(accountId) && patch.endedAt != null) changed.set(accountId, patch.endedAt)
        }
      }
    }
    if (update.amendRejected) {
      const sent = amending.get(update.amendRejected)
      amending.delete(update.amendRejected)
      if (sent !== undefined && shrinking.has(update.amendRejected)) shrinkRefused(update.amendRejected)
    }
    if (update.bracketSettled && amending.get(update.bracketSettled) === 'bracket')
      amending.delete(update.bracketSettled)
    // 网关代管的括号单腿跟着入场单（或它自己）的成交走
    const entries = new Set<string>()
    for (const change of update.orders) {
      const order = known.get(change.orderId)
      if (!order) continue
      if (isHeldLeg(order) && order.parentId) entries.add(order.parentId)
      else if (order.exchangeOrderId === null || !isBracketLeg(order)) entries.add(order.id)
    }
    for (const id of entries) syncHeldLegs(id)
    settleReplacements()
    exits.note(update)
    for (const { orderId, why } of update.cancelFailed ?? []) {
      if (!sweeping.has(orderId)) continue
      markStuck(orderId, why)
      sweepLater(orderId)
    }
    // 异步场所：发出后没回话的标待核实；请求有了结果的清掉在途记录（先标待核实再清：同一批里核实完的不会留着）
    if (update.unverified && update.unverified.length > 0) deps.inflight?.unverified?.(update.unverified)
    if (update.settled && update.settled.length > 0) deps.inflight?.after(update.settled)
    // 成交改了持仓：持仓平了或者反向了，原来的保护单（止盈止损）不再有意义，量比持仓大的缩到持仓那么大。
    const swept = new Set(update.fills.map((fill) => `${fill.accountId}|${fill.instrument}`))
    for (const { orderId } of update.cancelFailed ?? [])
      for (const [key, { cleared }] of closing) if (cleared?.delete(orderId)) swept.add(key)
    // 模拟盘部分成交后撤余单只回委托状态。此时附件才转为持仓保护，能保护的量还要扣去已经出场的量。
    // 只看刚结束的入场单，收缩或撤销附件自己的回报不会再触发清理。
    const remainingByEntry = new Map<string, Dec>()
    for (const { id, patch } of updates) {
      if (patch.state !== 'canceled' && patch.state !== 'expired') continue
      const entry = known.get(id)!
      if (patch.filledQty === '0' || isBracketLeg(entry) || isProtection(entry)) continue
      const account = accountOf(entry.accountId)
      if (account?.source !== 'paper' || account.paper?.market !== 'crypto') continue
      const legs = legsOfEntry(entry)
      if (!legs.some(isLiveOrder)) continue
      const remaining = legs.reduce((left, leg) => left.minus(leg.filledQty), dec(patch.filledQty))
      remainingByEntry.set(id, D.max(remaining, 0))
      swept.add(`${entry.accountId}|${entry.instrument}`)
    }
    for (const key of swept) {
      const [accountId, instrument] = splitPair(key, '|')
      sweepProtection(accountId, instrument, remainingByEntry)
      sweepClosedExits(accountId, instrument)
      sweepEngineExits(accountId, instrument)
    }
    // 等着缩的单，上一次改单有了结果就马上再看
    for (const { orderId } of update.orders) {
      const order = shrinking.has(orderId) ? orderOf(orderId) : undefined
      if (order && !swept.has(`${order.accountId}|${order.instrument}`))
        sweepEngineExits(order.accountId, order.instrument)
    }
    for (const accountId of byAccount.keys()) {
      const account = accountOf(accountId)
      if (account?.source === 'paper' || account?.source === 'replay') dropUnbacked(account)
    }
    // 成交改了盈亏与敞口：看看有没有限额越线（越线就给这个账户下锁）。
    for (const accountId of new Set(update.fills.map((fill) => fill.accountId))) {
      const account = accountOf(accountId)
      if (account && venueFor(account)) guard.sync(account)
    }
    exits.step()
    for (const id of update.settled ?? []) submitting.delete(id)
    for (const id of update.amended ?? []) {
      if (!recorded) continue
      const flight = moving.get(id)
      moving.delete(id)
      if (flight?.latest) followQuote(id, flight.latest, flight.best)
    }
    for (const [accountId, time] of changed) rejudge(accountId, time)
  }

  /**
   * 回放账户的进度写进台账：见到的最后一刻（接着继续时要核对），和每个品种已经撮合到哪一刻（接着继续从那里往后补）。
   * 跟同一批成交一起写：不会成交写了、进度没写，接回来把同一段行情再吃一遍。
   */
  function advanceProgress(account: Account, time: number | null) {
    const meta = account.replay
    if (!meta || meta.endedAt !== null) return
    const matchedTo = venue.matchedTo(account)
    if (matchedTo === null && (time === null || time <= meta.lastTime)) return
    write({
      type: 'account.update',
      account: account.id,
      patch: {
        replay: {
          lastTime: Math.max(meta.lastTime, time ?? 0),
          ...(matchedTo ? { matchedTo: { ...meta.matchedTo, ...matchedTo } } : {}),
        },
      },
    })
  }

  const isProtection = (order: Order) => exitLegOf(order)?.protection === true

  /**
   * 括号单的腿（入场单的止盈止损）记在出场单的委托号上：bracket:<入场单> 是场所认的（回放、模拟盘的 link、OKX 的 attachAlgoOrds），
   * held:<入场单> 是网关代管、还没发出去的，emul:<入场单> 是代管的、入场单成交后已经按成交量发出去的。
   */
  type LegMode = 'venue' | 'native' | 'held'
  const legGroup = (mode: LegMode, entryId: string) => `${mode === 'held' ? HELD_PREFIX : 'bracket:'}${entryId}`
  const isBracketLeg = (order: Order) => bracketEntryOf(order) !== null
  const legKeyOf = (order: Order): ExitLegName =>
    exitLegOf(order)?.leg ?? (order.type === 'limit' ? 'takeProfit' : 'stopLoss')
  const isHeldLeg = (order: Order) => /^(held|emul):/.test(order.exchangeOrderId ?? '')
  /** 代管的腿是第几对：一对里一边成交了，入场单后面再成交的换新的一对护着（held:<入场单>#2）。 */
  const roundOf = (order: Order) => Number(/^(?:held|emul):.+#(\d+)$/.exec(order.exchangeOrderId ?? '')?.[1] ?? 1)
  const allLegsOf = (entry: Order): Order[] =>
    ordersOf(entry.accountId).filter((order) => order.parentId === entry.id && isBracketLeg(order))
  /** 入场单现在用的那一对，不含前面用掉的。 */
  const legsOfEntry = (entry: Order): Order[] => {
    const all = allLegsOf(entry)
    const round = Math.max(1, ...all.map(roundOf))
    return all.filter((order) => roundOf(order) === round)
  }
  const legKind = (key: ExitLegName) => (key === 'takeProfit' ? ('limit' as const) : ('stop' as const))
  /** 一条腿要写进台账的那一行：止盈是限价单、止损是止损（市价）单，方向与入场相反，GTC。 */
  const legRow = (
    entry: { side: Side; qty: string },
    key: ExitLegName,
    price: string,
    now: number,
    trigger: TriggerPxType | null = null,
    auto?: AutoStop | null,
  ) => ({
    ...(trigger !== null ? { triggerPxType: trigger } : {}),
    side: (entry.side === 'buy' ? 'sell' : 'buy') as Side,
    type: legKind(key),
    tif: 'GTC',
    qty: entry.qty,
    price: key === 'takeProfit' ? price : null,
    stopPrice: key === 'stopLoss' ? price : null,
    state: 'working' as const,
    createdAt: now,
    exit: { leg: key, protection: false, ...(key === 'stopLoss' && auto ? { auto } : {}) },
    comment: legComment(BRACKET_TAG, key),
  })
  /** 双向持仓账户里括号单的腿作用在入场单开的那条腿上。 */
  const legPosSide = (account: Account, entry: { side: Side }): { posSide?: 'long' | 'short' } =>
    account.positionMode === 'hedge' ? { posSide: entry.side === 'buy' ? 'long' : 'short' } : {}
  /**
   * 新挂的入场单的腿归哪种接法：场所声明 none 的不能挂；emulate 的网关代管；nativeBracket 的随入场单发给交易所；别的场所自己认 link。
   * 挂着以后再加（attaching）时，交易所侧那一对只在下单时就带了腿的入场单上才能改（OKX 51538），没带过的网关代管。
   */
  const legModeOf = (target: Venue, entry: Order | null): LegMode | null => {
    if (entry) {
      const first = legsOfEntry(entry)[0]
      if (first) return isHeldLeg(first) ? 'held' : target.nativeBracket ? 'native' : 'venue'
    }
    if (target.brackets === 'none') return null
    if (target.brackets === 'emulate') return 'held'
    if (target.nativeBracket) return entry === null ? 'native' : 'held'
    return 'venue'
  }

  /**
   * 网关代管的腿（held / emul）跟着入场单走：入场单有了成交，还没发的腿按已成交量发出去（只减仓），已经发出去的量跟着长到已成交量；
   * 一条腿成交完，另一条撤（二选一）；入场单一手没成交就结束了，腿跟着撤。场所认 link 的腿（回放、模拟盘）由场所自己做这些。
   */
  const syncing = new Set<string>()
  const unsentLegs = new Set<string>()
  function syncHeldLegs(entryId: string) {
    // 场所同步回报改单的结果会经 persistNow 再进来：同一张入场单不重入
    if (syncing.has(entryId)) return
    syncing.add(entryId)
    try {
      syncHeldLegsNow(entryId)
    } catch (error) {
      followUpsDue = true
      throw error
    } finally {
      syncing.delete(entryId)
    }
  }
  function syncHeldLegsNow(entryId: string) {
    const entry = orderOf(entryId)
    if (!entry) return
    const legs = legsOfEntry(entry).filter(isHeldLeg)
    const live = legs.filter(isLiveOrder)
    const done = legs.find((leg) => leg.state === 'filled')
    if (live.length === 0 && !(done && isLiveOrder(entry))) return
    const account = accountOf(entry.accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target) return
    const now = target.now(account) ?? entry.createdAt
    /** 入场单成交了的，减去用掉的那几对已经平掉的。 */
    const uncovered = () => allLegsOf(entry).reduce((left, leg) => left.minus(leg.filledQty), dec(entry.filledQty))
    if (done) {
      // 入场单还会成交，或者已经多成交了一截：照原样换一对新的等着，不然后面的仓位没有止损（#3618）
      if ((isLiveOrder(entry) && dec(entry.qty).gt(entry.filledQty)) || uncovered().gt(0)) {
        const pair = [done, ...live]
        const left = allLegsOf(entry).reduce((rest, leg) => rest.minus(leg.filledQty), dec(entry.qty))
        const added = write({
          type: 'order.add',
          account: account.id,
          orders: pair.map((leg) => ({
            instrument: entry.instrument,
            ...legRow(
              { side: entry.side, qty: canon(left) },
              legKeyOf(leg),
              (leg.price ?? leg.stopPrice)!,
              now,
              leg.triggerPxType ?? null,
            ),
            ...(leg.exit ? { exit: leg.exit } : {}),
            reduceOnly: true,
            parentId: entry.id,
            exchangeOrderId: `${HELD_PREFIX}${entry.id}#${roundOf(done) + 1}`,
          })),
        })
        if (!added.ok) throw new Error(messageText(added.message))
      }
      for (const leg of live)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
        endLeg(leg, now, 'OCO：另一边已成交')
      if (legsOfEntry(entry).some(isLiveOrder) && uncovered().gt(0)) syncHeldLegsNow(entryId)
      return
    }
    const filled = uncovered()
    if (filled.isZero()) {
      if (!isLiveOrder(entry))
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        for (const leg of live) endLeg(leg, now, '入场单已结束，没有可平的仓位')
      return
    }
    const qty = canon(filled)
    const spec = specOn(account, entry.instrument)
    if (!spec) return
    const context = { target, account, spec }
    const syncLeg = (leg: Order) => {
      if (leg.exchangeOrderId?.startsWith(HELD_PREFIX)) {
        const checked = rules.submit('protection', context, {
          instrument: leg.instrument,
          side: leg.side,
          type: leg.type,
          qty,
          price: leg.price,
          stopPrice: leg.stopPrice,
        })
        if (!checked.ok) {
          unsentLegs.delete(leg.id)
          endLeg(leg, now, messageText(checked.message))
          return
        }
        // 记成「发出去了」和在途记录一起落盘：哪个写不进去都退回还没发，下次重发；台账没记上就不发，免得发两张
        transaction(() => {
          const marked = write({
            type: 'order.update',
            updates: [
              { id: leg.id, patch: { qty, exchangeOrderId: leg.exchangeOrderId!.replace(HELD_PREFIX, EMUL_PREFIX) } },
            ],
          })
          if (!marked.ok) throw new Error(messageText(marked.message))
          deps.inflight?.before([{ id: leg.id, accountId: account.id, venue: target.id }])
        })
        const request = {
          id: leg.id,
          accountId: account.id,
          ...checked.value,
          ...(leg.triggerPxType ? { triggerPxType: leg.triggerPxType } : {}),
          parentId: null,
          link: null,
          reduceOnly: true,
          ...legPosSide(account, entry),
        }
        unsentLegs.delete(leg.id)
        let sent: ReturnType<Venue['submit']>
        try {
          sent = target.submit(request, account)
        } catch (error) {
          // 不知道发没发出去：标待核实（场所去查，界面上看得到），不重发
          deps.inflight?.unverified?.([leg.id])
          throw error
        }
        if (sent.ok && sent.pending) submitting.add(leg.id)
        else deps.inflight?.after([leg.id])
        if (!sent.ok)
          write({
            type: 'order.update',
            updates: [
              {
                id: leg.id,
                // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
                patch: { state: 'rejected', endedAt: now, comment: `场所拒绝：${messageText(sent.message)}` },
              },
            ],
          })
      } else if (dec(leg.qty).lt(filled.plus(leg.filledQty))) {
        // 改单填的是总量：这条腿已经成交的要加回去，不然剩下挂着的比仓位少
        const qty = canon(filled.plus(leg.filledQty))
        const checked = rules.amend('protection', context, leg, { qty })
        if (!checked.ok) return
        const grown = sendAmend(target, leg.id, checked.value)
        if (grown.ok && grown.update) persistNow(grown.update)
        else if (grown.ok && !grown.pending) write({ type: 'order.update', updates: [{ id: leg.id, patch: { qty } }] })
      }
    }
    // 先发止损；一张没发成不挡另一张，全部试过再把头一个错误抛出去
    const waiting = live
      .filter((leg) => leg.exchangeOrderId?.startsWith(HELD_PREFIX))
      .sort((a, b) => Number(legKeyOf(b) === 'stopLoss') - Number(legKeyOf(a) === 'stopLoss'))
    // 先都记下「还没发出去」，发了才划掉：中途哪一步抛错，界面都看得到
    for (const leg of waiting) unsentLegs.add(leg.id)
    const failures: unknown[] = []
    for (const leg of [...waiting, ...live.filter((item) => !waiting.includes(item))]) {
      try {
        syncLeg(leg)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw failures[0]
  }
  /** 这条腿还挂在一张没结束的入场单上：是就是那张入场单。 */
  const bracketParentOf = (order: Order): Order | null => {
    if (!isBracketLeg(order) || !order.parentId || !isLiveOrder(order)) return null
    const parent = orderOf(order.parentId)
    return parent && isLiveOrder(parent) ? parent : null
  }
  /** 收掉一条代管的腿：已经发出去的经场所撤，还在台账里等的直接记撤销。 */
  function endLeg(leg: Order, now: number, why: string) {
    if (leg.exchangeOrderId?.startsWith(EMUL_PREFIX)) {
      dueSibling(leg, why)
      cancelSiblings()
      return
    }
    log.info('execution', `${leg.id} ${why}`)
    write({ type: 'order.update', updates: [{ id: leg.id, patch: { state: 'canceled', endedAt: now } }] })
  }

  /** 挂着的、管着现有仓位的止盈止损：仓位保护单，和入场单已经有成交的括号腿。 */
  const positionExits = (accountId: string, instrument: string): Order[] =>
    ordersOf(accountId).filter((order) => {
      if (!isLiveOrder(order) || order.instrument !== instrument) return false
      if (isProtection(order)) return true
      if (!isBracketLeg(order) || !order.parentId) return false
      return dec(orderOf(order.parentId)?.filledQty ?? '0').gt(0)
    })

  /** 平仓时留着的单：止盈止损，加上人自己挂的只减仓止损。本机撮合里不能做空的品种，卖出的止损触发时最多卖到没有仓位，也是只减仓。 */
  const guardsOf = (accountId: string, instrument: string): Order[] => {
    const account = accountOf(accountId)
    const longOnly = account !== undefined && !remote(account) && ensureSpec(instrument)?.allowShort === false
    const ids = new Set(positionExits(accountId, instrument).map((order) => order.id))
    return ordersOf(accountId).filter((order) => {
      if (!isLiveOrder(order) || order.instrument !== instrument) return false
      if (account?.source === 'paper' && order.by === 'strategy' && strategyLeg(order.clientId)?.kind === 'reverse')
        return false
      const stop = order.type === 'stop' || order.type === 'stop_limit'
      return (
        ids.has(order.id) ||
        (stop && (order.reduceOnly === true || (longOnly && order.side === 'sell')) && !isBracketLeg(order))
      )
    })
  }

  /**
   * 交易所的现货：OKX 的止盈止损、OCO 一挂上就冻结对应的币（帮助中心 Spot Trading - Instruction of Order Types，2026-12-26 读），
   * 不先撤就没有余额可卖。合约、回放、模拟盘不是这样。
   */
  const stopsFreezeBalance = (account: Account, spec: InstrumentSpec): boolean =>
    remote(account) && spec.kind === 'spot'
  /** 交易所账户：发出去的单、撤单都要等回报。 */
  const remote = (account: Account): boolean =>
    account.external !== null && account.source !== 'replay' && account.source !== 'paper'

  /**
   * 交易所账户点了平仓的品种：ids 是点的时候挂着的单，closeIds 是平仓单，side 是平仓的方向，双向持仓两边都平是 null。
   * 仓位确认没了以后把它们撤掉；told 是平仓以后又冒出来的单已经看过一遍。
   * cleared 是平仓单前面先撤的普通限价单和它的写法；没撤成的拿掉，仓位没了以后跟别的单一起再撤。
   */
  type Closing = {
    ids: Set<string>
    closeIds: string[]
    side: Side | null
    told: boolean
    cleared?: Map<string, string>
  }
  const closing = new Map<string, Closing>()
  /** 因为仓位没了已经去撤的单：撤单要等回报，不重复发；撤不掉的下一次对账再试。 */
  const sweeping = new Set<string>()
  /** 残留的单撤不掉：到 next 再撤，每次重新看仓位是不是真没了。 */
  const sweepAgain = new Map<string, { tries: number; next: number }>()
  /** 策略的出场单要缩、还没缩成的：改单在路上，或者被拒了等着再缩。跟撤单共用一套延后重试。 */
  const shrinking = new Set<string>()
  function sweepLater(orderId: string) {
    const tries = (sweepAgain.get(orderId)?.tries ?? 0) + 1
    sweepAgain.set(orderId, { tries, next: Date.now() + againIn(tries) })
  }
  function retrySweeps() {
    let due = false
    for (const [id, again] of sweepAgain) {
      const order = orderOf(id)
      if (!order || !isLiveOrder(order)) sweepAgain.delete(id)
      else if (again.next <= Date.now() && (sweeping.delete(id) || shrinking.has(id))) due = true
    }
    if (due) sweepVenueExits()
  }
  /**
   * 交易所账户的仓位没了以后收掉残留的单（回放与模拟盘由场所在成交那一刻收）。止盈止损不管仓位是怎么没的都收；
   * 别的挂单、引擎的腿、入场单还挂着的腿只在人点了平仓时收，别的时候归它们自己。
   */
  function sweepClosedExits(accountId: string, instrument: string) {
    const key = `${accountId}|${instrument}`
    const account = accountOf(accountId)
    if (!account || !remote(account)) return
    const flat = ledger
      .derive()
      .positions(accountId)
      .every((row) => row.instrument !== instrument || dec(row.qty).isZero())
    let asked = closing.get(key)
    const closes = (asked?.closeIds ?? []).flatMap((id) => orderOf(id) ?? [])
    const pending = closes.length === 0 || closes.some(isLiveOrder)
    const filled = closes.some((order) => order.state === 'filled')
    // 平仓没成，或者平掉以后又有了新的仓位：原来的单一张都不动
    if (asked && !pending && (!filled || (!flat && closes.every(exits.booked)))) {
      closing.delete(key)
      asked = undefined
    }
    let left = asked !== undefined && pending
    const exitIds = new Set(positionExits(accountId, instrument).map((order) => order.id))
    for (const order of ordersOf(accountId)) {
      const wanted = asked?.ids.has(order.id) === true
      if (!isLiveOrder(order) || order.instrument !== instrument || !(wanted || exitIds.has(order.id))) continue
      const parent = order.parentId ? orderOf(order.parentId) : undefined
      const ours = order.by !== 'strategy' && parent?.by !== 'strategy'
      if (!wanted && (!ours || (parent && isLiveOrder(parent)))) continue
      // 锁着（急停）时交易所账户里没人点平仓的止盈止损不收：急停刚撤的入场单可能已经成交、回报还没到，它正护着那个仓位（mayProtect）。解锁以后再收
      if (!wanted && lockEngaged()) continue
      const reduces = exitIds.has(order.id) || order.reduceOnly === true
      if (reduces ? reduceRoom({ accountId, instrument, side: order.side })?.isZero() !== true : !flat) {
        left = true
        sweeping.delete(order.id)
        continue
      }
      left = true
      if (asked?.cleared?.has(order.id)) continue
      // 入场单带的腿跟着入场单撤：入场单抢先成交了，它们要留着护住新成交的
      if (sweeping.has(order.id) || (parent && isLiveOrder(parent) && asked?.ids.has(parent.id))) continue
      const since = Math.min(order.createdAt, parent?.createdAt ?? order.createdAt)
      if (!venueFor(account)?.check(account).ok || !isFlat(account, instrument, since)) continue
      if (!mayClear(account, instrument, since)) continue
      if (
        order.exchangeOrderId?.startsWith('bracket:') &&
        ordersOf(accountId).some((other) => other.exchangeOrderId === order.exchangeOrderId && sweeping.has(other.id))
      )
        continue
      sweeping.add(order.id)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
      const result = cancelOrder(order, '仓位已平，挂单撤销')
      if (!result.ok) {
        const why = messageText(result.message)
        exits.note({ cancelFailed: [{ orderId: order.id, why, live: true }] })
        markStuck(order.id, why)
      }
    }
    if (asked && flat && !pending && !asked.told) {
      asked.told = true
      for (const order of ordersOf(accountId))
        if (
          isLiveOrder(order) &&
          order.instrument === instrument &&
          order.type !== 'market' &&
          order.side === asked.side &&
          !asked.ids.has(order.id) &&
          !exitIds.has(order.id) &&
          order.reduceOnly !== true
        )
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 记在单上的原因，是存档文字，不随界面语言变
          markStuck(order.id, '平仓的时候新挂的，不是只减仓')
    }
    if (!left) closing.delete(key)
  }

  /**
   * 台账说交易所账户没有仓位了，是不是真的：委托报了成交、成交明细还没到，或者对账时交易所说还有仓位，都不算，止损留着。
   * 只看 since 以后的委托。双向持仓不写成交，永远判不了。
   */
  function isFlat(account: Account, instrument: string, since: number): boolean {
    if (account.positionMode === 'hedge' || reports.split(account.id, instrument)) return false
    const mismatch = account.venue?.mismatch.find((item) => item.instrument === instrument)
    if (mismatch && !dec(mismatch.theirs).isZero() && reports.exchangePosition(account.id, instrument) !== 'zero')
      return false
    return ordersOf(account.id).every(
      (order) => order.instrument !== instrument || order.createdAt < since || exits.booked(order),
    )
  }

  /**
   * 台账说仓位没了，能不能据此撤单（#1992）。合约交易所会报仓位：对账时对不上的，或最近一次没核全的，只要它这次连上以后报的也是零就行，跟别的品种没读全无关。有仓位但算不出数量的不撤。
   * 现货不报仓位，看成交核对记录。
   */
  function mayClear(account: Account, instrument: string, since: number): boolean {
    const runs = (
      ledger.queryAll({ kind: 'reconcileRuns', account: account.id, order: 'desc' }) as ReconcileRun[]
    ).filter((run) => run.layer === 'trades')
    if (ensureSpec(instrument)?.kind === 'spot') return spotFlatIsSure(runs, instrument, since)
    const sure = !runs[0]?.gaps?.length && !account.venue?.mismatch.some((item) => item.instrument === instrument)
    const theirs = reports.exchangePosition(account.id, instrument)
    return theirs === 'zero' || (sure && theirs !== 'unsure')
  }

  /** 平仓前先撤的限价单（数量 @ 价格），抢先成交了的不算。 */
  const clearedOf = (mark: Closing | undefined): string =>
    [...(mark?.cleared ?? [])].flatMap(([id, text]) => (orderOf(id)?.state === 'filled' ? [] : [text])).join(', ')

  /** 平仓单被拒：原因后面写明先撤了哪几张限价单。 */
  function withCleared(change: VenueOrderChange) {
    const patch = patchOf(change)
    if (change.state !== 'rejected') return patch
    const mark = [...closing.values()].find((item) => item.closeIds.includes(change.orderId))
    const orders = clearedOf(mark)
    if (!orders) return patch
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 写进订单备注，是存档文字，不随界面语言变
    const text = `平仓前先撤了挂单，没有挂回：${orders}`
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    return { ...patch, comment: [change.comment, text].filter(Boolean).join('；').slice(0, 500) }
  }

  /** 仓位没了却撤不掉的止盈止损：记在单上，界面一直提醒到它没了为止。 */
  function markStuck(orderId: string, why: string) {
    const order = orderOf(orderId)
    if (!order || !isLiveOrder(order) || order.cancelFailed === why) return
    write({ type: 'order.update', updates: [{ id: orderId, patch: { cancelFailed: why.slice(0, 500) } }] })
    log.error('execution', `仓位已平，${orderId} 还挂着：${why}`)
  }

  /**
   * 回报写到这里，changed 现在跑一遍会不会做什么：在平仓、反手、撤单重挂的路上，有代管的腿，或者仓位没了而它的止盈止损还挂着。
   * 宁可多说有（多提交一次），不能漏：一阵成交里仓位中途平过一次，那一刻就要撤旧止损，不能等后面又开了仓。
   * 从头配对算仓位很贵，不每条都算：一个事务里算过一次以后，只减掉后来往平仓方向成交的量，减完还明显有仓位就不用再算。
   */
  const reportRooms = new Map<string, Dec>()
  function reportFollowUp(fills: readonly ReportedFill[] = [], first = true): boolean {
    if (first) reportRooms.clear()
    if (followUpsDue || closing.size > 0 || sweeping.size > 0 || replacing.size > 0 || exits.active()) return true
    for (const account of (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(remote)) {
      const seen = new Set<string>()
      for (const order of ledger.ordersView(account.id)) {
        if (order.type === 'market' && order.freed?.length) return true
        if (!isLiveOrder(order)) {
          // 只有一条代管的腿、它成交了，入场单还挂着：要给后面的成交备好新的一条
          if (order.state === 'filled' && order.parentId && isHeldLeg(order)) {
            const entry = orderOf(order.parentId)
            if (entry && isLiveOrder(entry)) return true
          }
          continue
        }
        if (isHeldLeg(order)) return true
        if (!isProtection(order) && !isBracketLeg(order)) continue
        const { instrument, side } = order
        const key = `${account.id}|${instrument}|${side}`
        if (seen.has(key)) continue
        seen.add(key)
        const known = reportRooms.get(key)
        if (known) {
          const left = fills
            .filter((item) => item.instrument === instrument && item.side === side)
            .reduce((sum, item) => sum.minus(dec(item.qty)), known)
          reportRooms.set(key, left)
          const spec = specOn(account, instrument)
          // 现货的手续费会扣掉一点币，不按成交量推
          if (spec && spec.kind !== 'spot' && left.gt(D.max(dec(spec.qtyStep), dec(spec.dustBelow ?? '0')))) continue
        }
        const room = reduceRoom({ accountId: account.id, instrument, side })
        if (!room || room.isZero()) return true
        reportRooms.set(key, room)
      }
    }
    return false
  }

  /** 交易所的回报不论从哪条来（推送、快照、核实），仓位没了就收掉残留的止盈止损。 */
  function sweepVenueExits() {
    for (const account of (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(remote)) {
      // 没有保护单、括号腿或平仓请求的品种无需清理，避免每批回报都复制全部历史委托再推仓位。
      const instruments = new Set<string>()
      const protectedInstruments = new Set<string>()
      for (const order of ledger.ordersView(account.id)) {
        if (!isLiveOrder(order) || isSliceChild(order)) continue
        if (order.type !== 'market') instruments.add(order.instrument)
        if (isProtection(order) || isBracketLeg(order)) protectedInstruments.add(order.instrument)
      }
      for (const key of closing.keys())
        if (splitPair(key, '|')[0] === account.id) instruments.add(splitPair(key, '|')[1])
      for (const instrument of instruments) {
        attempt(`engine exits of ${account.id} ${instrument}`, () => sweepEngineExits(account.id, instrument))
        if (!protectedInstruments.has(instrument) && !closing.has(`${account.id}|${instrument}`)) continue
        if (exits.replacing(account.id, instrument)) continue
        attempt(`leftover exits of ${account.id} ${instrument}`, () => sweepClosedExits(account.id, instrument))
        if (
          account.external?.provider === 'okx' &&
          account.venue?.baselined &&
          !account.venue.hedge &&
          !account.venue.mismatch.some((row) => row.instrument === instrument) &&
          !reports.split(account.id, instrument) &&
          !dec(netQty(account.id, instrument)).isZero() &&
          // 入场单报了成交、成交还没记全时，台账的仓位偏小，这时缩会少保护
          ordersOf(account.id).every(
            (order) =>
              order.instrument !== instrument ||
              !isLiveOrder(order) ||
              !order.parentId ||
              ((entry) => !entry || exits.booked(entry))(orderOf(order.parentId)),
          )
        )
          attempt(`resize ${account.id} ${instrument}`, () => sweepProtection(account.id, instrument, new Map()))
      }
    }
  }

  // 本机模拟盘与回放的随单止盈止损在入场成交后也保护净持仓。尚未成交的入场单仍独立管理。
  function protectsPosition(account: Account, order: Order) {
    if (isProtection(order)) return true
    if (
      (account.source !== 'paper' && account.source !== 'replay' && account.external?.provider !== 'okx') ||
      !isBracketLeg(order) ||
      !order.parentId
    )
      return false
    const parent = orderOf(order.parentId)
    return parent && !isLiveOrder(parent) && dec(parent.filledQty).gt(0)
  }

  function wrongExitSide(key: ExitLegName, long: boolean, price: string, last: string | null) {
    if (last === null) return null
    const above = key === 'takeProfit' ? long : !long
    if (above ? dec(price).gt(last) : dec(price).lt(last)) return null
    const leg =
      key === 'takeProfit'
        ? /*i18n*/ { id: 'execution.leg.takeProfit', message: '止盈' }
        : /*i18n*/ { id: 'execution.leg.stopLoss', message: '止损' }
    return reject(
      'invalid',
      /*i18n*/ {
        id: 'execution.invalid.legSide',
        message: '{leg}价要{direction}最新价 {last}',
        values: { leg, direction: above ? DIR_ABOVE : DIR_BELOW, last },
      },
    )
  }

  /** 持仓上的保护单跟着持仓走：平了或反向了就撤；比持仓大的缩到持仓那么大（不然成交了会反向开仓）。 */
  const resized = new Map<string, string>()
  function sweepProtection(accountId: string, instrument: string, remainingByEntry: ReadonlyMap<string, Dec>) {
    const account = accountOf(accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target) return
    const live = ordersOf(accountId).filter(
      (order) => isLiveOrder(order) && order.instrument === instrument && protectsPosition(account, order),
    )
    if (live.length === 0) return
    const held = dec(netQty(accountId, instrument))
    const remoteGroups = remote(account) ? new Set<string>() : null
    for (const order of live) {
      if (remoteGroups) {
        const key = order.exchangeOrderId?.startsWith(EMUL_PREFIX) ? order.id : protectionGroup(order)
        if (remoteGroups.has(key)) continue
        remoteGroups.add(key)
      }
      // 每张各自缩到不超过净仓（刚结束的入场单还要不超过它剩下的量），不替别的单让额度：加起来比仓位大没关系，触发时场所按当时的净仓截断
      const cap = D.min(held.abs(), remainingByEntry.get(protectionGroup(order)) ?? held.abs())
      if (cap.isZero() || (order.side === 'sell' ? held.lt(0) : held.gt(0))) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
        cancelOrder(order, '仓位已平，保护单撤销')
        continue
      }
      const left = dec(order.qty).minus(dec(order.filledQty))
      if (left.gt(cap)) {
        const spec = specOn(account, instrument)
        if (!spec) continue
        const checked = rules.amend('protection', { target, account, spec }, order, {
          qty: canon(dec(order.filledQty).plus(cap)),
        })
        if (!checked.ok) continue
        // 交易所拒过的同一个量不再反复发：单子比仓位大不会多平
        if (remoteGroups) {
          if (resized.get(order.id) === canon(cap)) continue
          if (amending.has(order.id) || target.amending?.(order.id)) continue
          resized.set(order.id, canon(cap))
        }
        const result = sendAmend(target, order.id, checked.value)
        if (result.ok && result.update) persist(result.update)
      }
    }
  }
  const patchOf = (change: VenueOrderChange) => ({
    state: change.state,
    filledQty: change.filledQty,
    avgPrice: change.avgPrice,
    endedAt: change.endedAt,
    ...(change.comment !== undefined ? { comment: change.comment } : {}),
    ...(change.qty !== undefined ? { qty: change.qty } : {}),
    ...(change.price !== undefined ? { price: change.price } : {}),
    ...(change.stopPrice !== undefined ? { stopPrice: change.stopPrice } : {}),
    ...(change.slice ? { slice: change.slice } : {}),
    ...(change.triggerPxType !== undefined ? { triggerPxType: change.triggerPxType } : {}),
    ...(change.exit ? { exit: change.exit } : {}),
    ...(change.exchangeOrderId !== undefined ? { exchangeOrderId: change.exchangeOrderId } : {}),
    ...(change.deferred !== undefined ? { deferred: change.deferred } : {}),
    ...(change.activeFrom !== undefined ? { activeFrom: change.activeFrom } : {}),
    ...(change.queue !== undefined ? { queue: change.queue } : {}),
    ...(change.crossing !== undefined ? { crossing: change.crossing } : {}),
  })
  // 交易所场所（#407）：工厂在这里调，场所拿到只读的台账句柄；它们的动静（被拒、待核实、核实结果）同回放场所一样经 persist 写进台账
  const lookup: VenueLookup = {
    clientId: clientOrderIdOf,
    order: orderOf,
    account: accountOf,
    liveOrders: (accountId) => ordersOf(accountId).filter(isLiveOrder),
    ordersOf,
    legsOf: (orderId) => {
      const order = orderOf(orderId)
      const group = order?.exchangeOrderId ?? ''
      return order && group.startsWith('bracket:')
        ? ordersOf(order.accountId).filter((item) => item.exchangeOrderId === group && exitLegOf(item) !== null)
        : []
    },
    unverified: () => ordersOf().filter((order) => isLiveOrder(order) && deps.isUnverified?.(order.id) === true),
    net: netQty,
    fills: (accountId, instrument) =>
      (ledger.queryAll({ kind: 'trades', account: accountId, instrument }) as Trade[]).map((trade) => ({
        side: trade.side,
        qty: trade.qty,
        time: trade.time,
        opening: trade.kind === 'opening',
      })),
  }
  // 模拟盘场所（#1108）：同回放场所一套撮合，接实时行情；成交经 persist 写台账，下单走同一条网关、锁、风控
  const paperMade = deps.paper
    ? createReplayVenue({
        ...liquidationDeps,
        ...triggers,
        port: {
          current: () => ({ session: 1, time: deps.paper!.feed.now() }),
          subscribe: () => () => {},
          fidelity: () => 'tick',
          tape: (_session, instrument, onPrints, onState, _after, resting) =>
            deps.paper!.feed.tape(instrument, onPrints, (up) => onState(up ? null : { state: 'behind' }), resting),
          bars: () => () => {},
        },
        token: 'paper',
        specOf: specOfVenue,
        reduceRoom,
        onAccepted,
        paper: {
          rules: deps.paper.rules,
          lookup,
          judge: deps.paper.feed.judge,
          bookQuote: deps.paper.feed.bookQuote,
          reduction: (id) => ledger.strategies().reduction(id),
        },
        paperCash: ({ accountId, orderIds }) => {
          const account = accountOf(accountId)
          return account?.paper ? paperAvailable(account, orderIds) : null
        },
      })
    : null
  const paperVenue = paperMade && deps.decorateVenue ? deps.decorateVenue(paperMade) : paperMade
  const extraVenues = [...(deps.venues ?? []).map((make) => make(lookup)), ...(paperVenue ? [paperVenue] : [])]
  venues.push(...extraVenues)
  const stopUpdates = [decorated, ...extraVenues].map((item) => item.onUpdate(persist))
  // ATAS TradingPanel，2026-12-29。跟随同侧最优报价，沿用改单的风控和场所确认。
  for (const target of extraVenues) {
    if (target.id !== 'okx' || !target.onPrice) continue
    stopUpdates.push(
      target.onPrice((instrument, _prices, applies) => {
        for (const order of ledger.queryAll({
          kind: 'orders',
          instrument,
          states: ['working', 'partial'],
        }) as Order[]) {
          const m = order.slice?.method
          if (
            (m?.kind !== 'pullback' && m?.kind !== 'close_chase') ||
            order.instrument !== instrument ||
            !isLiveOrder(order) ||
            !order.exchangeOrderId ||
            deps.isUnverified?.(order.id)
          )
            continue
          const account = accountOf(order.accountId)
          if (!account || venueFor(account) !== target || applies?.(account) === false) continue
          const book = arrivalFor(target, account, instrument, target.now(account) ?? wallNow())
          const best = order.side === 'buy' ? book?.bid : book?.ask
          const spec = ensureSpec(instrument)
          if (!best || !spec) continue
          const price = canon(followPrice(m, order.side, dec(best), dec(spec.tickSize)))
          if (price !== order.price) command(account.id, () => amend(order.id, { price }, 'ui', undefined, true))
        }
      }),
    )
  }
  const stopWithdrawals = ledger.onWithdrawal((accountId, save) =>
    command(accountId, () => {
      const result = save()
      if (!result.ok && matching) throw new Error(messageText(result.message))
      if (result.ok) rejudge(accountId)
      return result
    }),
  )

  // 交易所账户的平仓、反手（要等回报的那几步）
  const exits = createVenueExits({
    storage,
    isUnverified: (id) => deps.isUnverified?.(id) === true,
    canRebuild,
    rules,
    specOn,
    ledger,
    write,
    transaction,
    inflight: deps.inflight,
    now: wallNow,
    log,
    accountOf,
    venueFor,
    ordersOf,
    isLive: isLiveOrder,
    floor: floorToStep,
    heldOf: (accountId, instrument) => floorToStep(dec(netQty(accountId, instrument)), instrument, accountId),
    sweep: () => sweepVenueExits(),
    isFlat: (accountId, instrument, since) => {
      const account = accountOf(accountId)
      return account !== undefined && isFlat(account, instrument, since)
    },
    release: (target, orders, notify, resume) =>
      runPlan(target, [
        ...orders.map((order): PlanStep => ({
          kind: 'release',
          id: order.id,
          run: () => {
            const sent = cancelOrder(order)
            notify(order, sent)
            return sent
          },
        })),
        { kind: 'close', run: resume },
      ]),
    openBlock: (account, order, qty) => {
      const spec = ensureSpec(order.instrument)
      const target = venueFor(account)
      if (!spec || !target)
        return reject('unknown', /*i18n*/ { id: 'execution.unknown.instrumentShort', message: '不认得品种' })
      const { side, instrument } = order
      const price = target.lastPrice(account, instrument)
      return (
        lockGate('increase') ??
        guard.check(account, { instrument, side, qty: dec(qty), price, spec, ownId: order.id }) ??
        marginBlock(account, spec, { side, qty, price }, { dropOrder: order.id })
      )
    },
    changed: () => bump(),
  })

  // ---- 下单 ----

  /** 只减仓的单平的是哪条腿：双向持仓卖平多、买平空，净持仓不分腿。 */
  /** 这个方向的单能减的那几份（OKX 报了全仓、逐仓才有）；别的账户是空的。 */
  const booksToReduce = (account: Account, instrument: string, side: Side) =>
    (account.venue?.positions ?? []).filter(
      (book) => book.instrument === instrument && dec(book.qty).isNegative() === (side === 'buy'),
    )
  const exitOf = (account: Account, instrument: string, side: Side) => {
    // 减的是哪份就用哪份的保证金模式，不看账户里存的
    const [book] = booksToReduce(account, instrument, side)
    return {
      leg: account.positionMode === 'hedge' ? (side === 'sell' ? ('long' as const) : ('short' as const)) : null,
      ...(book ? { marginMode: book.mode } : {}),
    }
  }

  /** entry 之后可以跟括号单的出场单；返回入场单的 id。 */
  function submitAll(
    prepared: Prepared,
    withBracket: boolean,
    deferred = false,
    provenance?: {
      by: IntentBy
      intentId: string
      clientId: string | null
      exit?: { leg: 'takeProfit' | 'stopLoss'; protection: boolean }
    },
    /** 平仓（只减仓）：双向持仓账户要指明平的是哪条腿（#407 第 5 条）；净持仓账户 leg 是 null。 */
    exit?: { leg: 'long' | 'short' | null; marginMode?: MarginMode | undefined },
    /** 反手（模拟盘、回放）：一张单平掉再反向开。 */
    flips = false,
    slice?: SliceRun,
  ): GatewayResult {
    const { account, venue: target, takeProfit, stopLoss, takeProfitTrigger, stopLossTrigger, comment } = prepared
    const instrument = prepared.spec.ref
    const now = target.now(account)
    if (now === null) return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
    const entry = prepared.checked
    const wantsLegs = withBracket && (takeProfit !== null || stopLoss !== null)
    const unlinked = wantsLegs ? target.noLinkedExits?.(entry.instrument) : null
    if (unlinked) return reject('venue', unlinked)
    const mode = wantsLegs ? legModeOf(target, null) : null
    if (wantsLegs && mode === null)
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.brackets.unsupported', message: '这个账户的场所不能给挂单挂止盈止损' },
      )
    // 括号单的腿与挂着以后再挂（setBrackets）是同一种行：legRow
    const legs = (
      [
        ['takeProfit', takeProfit],
        ['stopLoss', stopLoss],
      ] as const
    ).flatMap(([key, price]) =>
      wantsLegs && price !== null
        ? [
            legRow(
              entry,
              key,
              price,
              now,
              key === 'takeProfit' ? takeProfitTrigger : stopLossTrigger,
              prepared.autoStop,
            ),
          ]
        : [],
    )
    const inputs = [{ ...entry, comment }, ...legs]
    const checked = [prepared.checked]
    for (const leg of legs) {
      const result = rules.submit(
        'protection',
        { account, target, spec: prepared.spec },
        { instrument, side: leg.side, type: leg.type, qty: leg.qty, price: leg.price, stopPrice: leg.stopPrice },
      )
      if (!result.ok) return result
      checked.push(result.value)
    }
    const added = write({
      type: 'order.add',
      account: account.id,
      orders: inputs.map((input, index) => ({
        ...(index === 0 && slice ? { slice } : {}),
        instrument,
        side: input.side,
        type: input.type,
        tif: index === 0 ? prepared.tif : 'GTC',
        qty: input.qty,
        price: input.price,
        stopPrice: input.stopPrice,
        ...('triggerPxType' in input ? { triggerPxType: input.triggerPxType } : {}),
        ...(index > 0 || exit ? { reduceOnly: true } : {}),
        ...(index === 0 && deferred && (account.source === 'paper' || account.source === 'replay')
          ? { marginDeferred: true as const }
          : {}),
        ...(index === 0 && prepared.ocoGroupId ? { ocoGroupId: prepared.ocoGroupId } : {}),
        ...(index === 0 && prepared.closeOnTrigger ? { closeOnTrigger: true } : {}),
        ...('exit' in input ? { exit: input.exit } : {}),
        state: 'working' as const,
        createdAt: now,
        comment: input.comment,
        // 引擎的单记下谁决定的、指向哪条意图、引擎自己的委托号；只有入场那一张（第一张）带
        ...(provenance && input === inputs[0] ? provenance : {}),
      })),
    })
    if (!added.ok || !added.ids)
      return reject(
        'ledger',
        added.ok ? /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' } : added.message,
      )
    const ids = added.ids
    // 出场单记下它属于哪张入场单：接着继续上次的回放交易时据此接回括号单。
    if (ids.length > 1)
      write({
        type: 'order.update',
        updates: ids.slice(1).map((id) => ({
          id,
          patch: { exchangeOrderId: legGroup(mode ?? 'venue', at(ids, 0)), parentId: at(ids, 0) },
        })),
      })
    // 订单先落盘，再发给场所：在途记录和事务提交都在 before 里；回话之后 after 清掉
    deps.inflight?.before(ids.map((id) => ({ id, accountId: account.id, venue: target.id })))
    // 双向持仓账户每张单都指明腿：开多 = buy + long、开空 = sell + short；平仓的单（exit）指明平的那条腿
    const hedge = account.positionMode === 'hedge'
    const leg: 'long' | 'short' | null = !hedge ? null : exit ? exit.leg : entry.side === 'buy' ? 'long' : 'short'
    const nativeExits = mode === 'native' && inputs.length > 1
    // 代管的腿（held）先留在台账，入场单成交了才发（syncHeldLegs）
    const sendCount = nativeExits || mode === 'held' ? 1 : inputs.length
    const pendingIds: string[] = []
    const submit = (index: number): GatewayResult => {
      const input = at(inputs, index)
      const sent = target.submit(
        {
          id: at(ids, index),
          accountId: account.id,
          ...at(checked, index),
          ...(index === 0 && slice ? { slice } : {}),
          ...('triggerPxType' in input ? { triggerPxType: input.triggerPxType } : {}),
          parentId: index === 0 ? null : at(ids, 0),
          link: index === 0 ? null : 'bracket',
          ...(flips ? { flips: true } : {}),
          ...(index === 0 ? { tif: prepared.tif } : {}),
          ...(index === 0 && prepared.ocoGroupId ? { ocoGroupId: prepared.ocoGroupId } : {}),
          ...(index === 0 && prepared.closeOnTrigger ? { closeOnTrigger: true } : {}),
          // 出场单（括号单的止盈止损）永远只减仓
          ...(index > 0 || exit ? { reduceOnly: true } : {}),
          ...(leg !== null ? { posSide: leg } : {}),
          ...(exit?.marginMode ? { marginMode: exit.marginMode } : {}),
          ...(index === 0 && nativeExits
            ? {
                bracket: {
                  ...(takeProfit !== null
                    ? {
                        takeProfit: {
                          id: at(ids, 1),
                          price: takeProfit,
                          ...(takeProfitTrigger ? { triggerPxType: takeProfitTrigger } : {}),
                        },
                      }
                    : {}),
                  ...(stopLoss !== null
                    ? {
                        stopLoss: {
                          id: at(ids, takeProfit !== null ? 2 : 1),
                          stopPrice: stopLoss,
                          ...(stopLossTrigger ? { triggerPxType: stopLossTrigger } : {}),
                        },
                      }
                    : {}),
                },
              }
            : {}),
        },
        account,
      )
      const id = at(ids, index)
      if (sent.ok && sent.pending) pendingIds.push(id)
      return sent.ok ? { ...sent, id } : sent
    }
    const outcome =
      sendCount === 1
        ? submit(0)
        : runPlan(
            target,
            ids.slice(0, sendCount).map((id, index) => ({ kind: 'add', id, run: () => submit(index) })),
          )
    if (!outcome.ok) {
      const failed = ids.filter((id) => !outcome.ids?.includes(id) && isLiveOrder(orderOf(id)!))
      if (failed.length)
        write({
          type: 'order.update',
          updates: failed.map((id) => ({
            id,
            patch: { state: 'rejected' as const, endedAt: now, comment: messageText(outcome.message) },
          })),
        })
      deps.inflight?.after(ids.filter((id) => !pendingIds.includes(id)))
      return outcome
    }
    // 异步场所（交易所）的单还在路上：在途记录留着，等场所回话（VenueUpdate.settled）再清；交给原生括号的出场单跟着入场单走
    if (nativeExits && pendingIds.length) for (const id of ids) submitting.add(id)
    deps.inflight?.after(ids.filter((id) => !pendingIds.includes(id)))
    log.info(
      'execution',
      `${account.name} ${entry.side === 'buy' ? '买' : '卖'} ${entry.qty} ${instrument}（${entry.type}${entry.price ? ` @${entry.price}` : ''}${entry.stopPrice ? ` 触发 ${entry.stopPrice}` : ''}）已提交${inputs.length > 1 ? '，带括号单' : ''}`,
    )
    return { ok: true, id: at(ids, 0), ids, ...(pendingIds.length ? { pending: true as const } : {}) }
  }

  type By = 'ui' | 'accepted'
  const allowedBy = (by: unknown): by is By => by === 'ui' || by === 'accepted'
  const actorResult = () =>
    reject(
      'actor',
      /*i18n*/ {
        id: 'execution.actor.agentCannotPlace',
        message: 'Agent 不能直接下单：提交待确认的订单，由人接受后才进 Gateway',
      },
    )

  function screenOrder(request: OrderRequest, write = true, engine?: EngineCall) {
    const prepared = prepare(request, false, engine)
    const locked = lockEngaged()
    if (!('account' in prepared)) return (locked ? lockGate(null) : null) ?? prepared
    const { account, spec, venue: target } = prepared
    const { side } = request
    const explicit = request.reduceOnly === true
    const net = explicit
      ? reducingNet(account, spec.ref, side)
      : account.positionMode === 'hedge'
        ? ZERO
        : dec(netQty(account.id, spec.ref))
    const withExits = prepared.takeProfit !== null || prepared.stopLoss !== null
    const qty = dec(prepared.qty)
    // 引擎只在 call 里声明只减仓时，自己挂着的出场单也不占可平量
    const claimed = () =>
      restingSameSideQty(
        ordersOf(account.id).filter((order) => !sharesExitRoom(account, order, engine, prepared)),
        account.id,
        spec.ref,
        side,
      )
    if (locked) {
      const resting = explicit ? ZERO : claimed()
      const gated = lockGate(classifyPlace({ side, qty, withExits }, net, resting))
      if (gated) return gated
    }
    if (!engine) {
      const invalid = validateSlice(request, prepared)
      if (invalid) return invalid
    }
    if (explicit) {
      const grows = reduceOnlyBlock(prepared, side, undefined, engine)
      if (grows) return grows
    }
    const risk = guard.assess(
      account,
      {
        instrument: spec.ref,
        side,
        qty,
        price: prepared.price ?? prepared.stopPrice ?? target.lastPrice(account, spec.ref),
        spec,
        reducing:
          explicit || (engine?.reduceOnly === true && !withExits && !increasesPosition({ side, qty }, net, claimed())),
        withExits,
      },
      write,
    )
    if (!('reduceOnly' in risk)) return risk
    const restricted = locked || risk.reduceOnly
    if ((restricted || explicit) && request.type !== 'market' && spec.allowShort !== false && !target.reduceOnly)
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.reduceOnly.unsupported', message: '这个场所不支持只减仓，不能挂单' },
      )
    const closing =
      !engine &&
      (request.type === 'stop' || request.type === 'stop_limit') &&
      account.positionMode !== 'hedge' &&
      spec.allowShort !== false &&
      !withExits &&
      qty.lte(side === 'sell' ? net : net.negated())
    return { prepared, reduceOnly: explicit || engine?.reduceOnly === true || closing || restricted }
  }

  function reductionOrders(account: Account) {
    const orders = ordersOf(account.id)
    // 双向账户里，同为卖单的开空和平多不共用可平量。
    return account.positionMode === 'hedge'
      ? orders.filter(
          (order) => isLiveOrder(order) && (order.reduceOnly || intentOf(order)?.request.reduceOnly !== false),
        )
      : orders
  }

  /**
   * 只减仓的单（下单面板「平仓」页签）：成交后会加仓或开出反向仓位就拒，平仓永远不会开出反方向。
   * 双向持仓账户按要平的那条腿判（卖平多、买平空），净持仓按净仓判；同向挂着的减仓单先占掉额度（同交易锁的判据）。
   */
  function reduceOnlyBlock(
    prepared: Pick<Prepared, 'account' | 'spec' | 'price' | 'stopPrice' | 'qty' | 'takeProfit' | 'stopLoss'>,
    side: Side,
    omit?: string,
    engine?: EngineCall,
  ): GatewayResult | null {
    if (prepared.takeProfit !== null || prepared.stopLoss !== null)
      return reject('invalid', /*i18n*/ { id: 'execution.reduceOnly.noExits', message: '只减仓的单不能带止盈止损' })
    const { account, spec } = prepared
    const books =
      account.positionMode === 'hedge'
        ? booksToReduce(account, spec.ref, side)
        : (account.venue?.positions ?? []).filter((book) => book.instrument === spec.ref)
    if (books.length > 1)
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.reduceOnly.manyBooks',
          message: '这个品种有全仓、逐仓几份仓位，分不清减哪一份；到仓位表里选一份平',
        },
      )
    const net = reducingNet(account, spec.ref, side)
    // 模拟策略止损触发时才按实仓和批次扣量，挂单和换单时仍须校验方向与数量。
    const stop =
      account.source === 'paper' &&
      engine?.paperStrategy &&
      engine.reduceOnly &&
      engine.protection === 'stopLoss' &&
      prepared.stopPrice !== null &&
      prepared.price === null
    // 市价平仓不跟只减仓的止损抢额度。
    const guards =
      prepared.price === null && prepared.stopPrice === null ? guardsOf(account.id, spec.ref).map(({ id }) => id) : []
    const resting = stop
      ? ZERO
      : restingSameSideQty(
          reductionOrders(account).filter(
            (order) => !guards.includes(order.id) && !sharesExitRoom(account, order, engine, prepared),
          ),
          account.id,
          spec.ref,
          side,
          omit,
        )
    if (classifyPlace({ side, qty: dec(prepared.qty), withExits: false }, net, resting) === 'reduce') return null
    return reject(
      'position',
      /*i18n*/ {
        id: 'execution.reduceOnly.grows',
        message: '只减仓：这张单会加仓或开出反向仓位（{instrument} 可平的不够），没下',
        values: { instrument: spec.ref },
      },
    )
  }

  /**
   * 下单。by 是 'ui'（人在界面上点的）、'accepted'（Agent 提交、人接受了的）或 'engine'（Nautilus 下单策略的意图，#1490，
   * 必须带 engine：实例编号、状态和额度）。
   */
  function place(
    request: OrderRequest,
    by: By | 'engine',
    engine?: EngineCall,
    accepted?: { agent: string; reason?: string },
  ): GatewayResult {
    const halted = stoppedFor(request?.account)
    if (halted) return halted
    if (request?.slice && by !== 'ui') return actorResult()
    if (by === 'engine') return placeEngine(request, engine)
    if (!allowedBy(by)) return actorResult()
    // 人与被接受的 Agent 的单也记意图（#1992）：放行的挂在单上，被拦的也记，订单追踪才有「谁发起、为什么没下」
    const comment = accepted?.reason ?? request?.comment
    const trace: HumanTrace = {
      by: by === 'ui' ? 'human' : 'assistant_approved',
      agent: accepted?.agent ?? null,
      intentId: null,
      reason: typeof comment === 'string' && comment.length <= MAX_COMMENT ? comment.trim() : '',
      stop: normalize(request?.stopLoss),
      target: normalize(request?.takeProfit),
    }
    const result = placeChecked(request, trace)
    return result.ok || trace.intentId !== null ? result : recordHumanRejected(request, trace, result)
  }

  /**
   * 打板草稿下单（#2453）：没有确认凭据的、不是本机 A 股模拟账户的，在这里就拒，不碰任何场所（limit-up-intake.ts）；
   * 放行的跟人手下的单走同一段检查（交易锁、账户限额、资金、A 股规则、意图记录）。
   */
  function placeLimitUp(request: OrderRequest, approval: LimitUpApproval): GatewayResult {
    const account = isRecord(request) ? accountOf(request.account) : undefined
    const blocked = limitUpBlock(isRecord(request) ? request : {}, approval, account, account && venueFor(account))
    if (blocked) return reject(blocked.code, blocked.message, blocked.rule)
    return place(request, 'ui')
  }

  type HumanTrace = Pick<IntentPlan, 'reason' | 'stop' | 'target'> & {
    by: 'human' | 'assistant_approved'
    agent: string | null
    intentId: string | null
  }

  /** 决定那一刻的到达价：场所给的行情快照按 pickArrival 的顺序取（中间价 → 最新成交 → 标记价），陈旧或没有就不记（滑点算不出）。 */
  function arrivalFor(target: Venue | undefined, account: Account, instrument: string, time: number) {
    return pickArrival(target?.quote?.(account, instrument), time)
  }

  // #2574：只用决定时的请求和同一次到达价。拒单也走这里，不为补计划另查行情或写品种。
  function planAtDecision(
    { reason, stop, target }: HumanTrace,
    request: IntentRequest,
    instrument: string,
    arrival: Intent['arrival'],
  ): IntentPlan | null {
    if (!reason && stop === null && target === null) return null
    let entry = request.type === 'stop' ? request.stopPrice : request.price
    if (request.type === 'market') {
      const book = arrivalBook(arrival)
      const bid = parseDec(book?.bid)
      const ask = parseDec(book?.ask)
      entry = bid?.gt(0) && ask?.gt(0) ? canon(bid.plus(ask).div(2)) : null
    }
    let initialRisk: string | null = null
    const spec = stop === null ? undefined : (specKnown(instrument) ?? deps.specFor(instrument))
    const from = parseDec(entry)
    const to = parseDec(stop)
    if (spec && from?.gt(0) && to?.gt(0)) {
      // 同台账 pairing.ts 的盈亏币种：反向合约按倒数价差计基础币，其余按价差计报价币。
      const distance = spec.kind === 'inverse' ? dec('1').div(to).minus(dec('1').div(from)) : from.minus(to)
      const risk = distance
        .abs()
        .times(request.qty)
        .times(spec.contractSize ?? '1')
      if (risk.isFinite() && risk.gt(0)) initialRisk = canon(risk)
    }
    return { reason, entry, stop, target, initialRisk }
  }

  /** 记一条人或被接受的 Agent 的意图；记不进去返回 null，不影响下单。 */
  function recordHumanIntent(
    trace: HumanTrace,
    account: Account,
    target: Venue | undefined,
    instrument: string,
    request: IntentRequest,
    verdict: IntentVerdict,
    rulesHit: string[],
    reason: Message | null,
  ): string | null {
    const time = target?.now(account) ?? wallNow()
    const assistant = trace.by === 'assistant_approved'
    const arrival = arrivalFor(target, account, instrument, time)
    // 被拒的请求本身可能无法存为意图，保留原来的业务拒绝原因。
    const saveIntent = verdict === 'rejected' ? record : write
    const written = saveIntent({
      type: 'intent.add',
      account: account.id,
      intents: [
        {
          instrument,
          time,
          by: trace.by,
          ...(assistant
            ? {
                agent: trace.agent ?? 'agent',
                approvedBy: 'ui',
                approvedAt: time,
                verdict: verdict === 'allowed' ? 'approved' : verdict,
              }
            : { verdict }),
          rulesHit,
          ...(reason ? { reason } : {}),
          request,
          arrival,
          plan: planAtDecision(trace, request, instrument, arrival),
        },
      ],
    })
    return written.ok && written.ids ? (written.ids[0] ?? null) : null
  }

  /** 被拦下的人工单：能认出账户和品种的，记一条被拒的意图（命中的规则与网关的原话）。 */
  function recordHumanRejected(request: unknown, trace: HumanTrace, result: GatewayResult): GatewayResult {
    if (result.ok || !isRecord(request)) return result
    const account = accountOf(request.account)
    const qty = normalize(request.qty)
    if (
      account &&
      typeof request.instrument === 'string' &&
      (request.side === 'buy' || request.side === 'sell') &&
      ['market', 'limit', 'stop', 'stop_limit'].includes(request.type as string) &&
      qty !== null
    ) {
      const price = request.price === undefined || request.price === null ? null : normalize(request.price)
      const stopPrice =
        request.stopPrice === undefined || request.stopPrice === null ? null : normalize(request.stopPrice)
      recordHumanIntent(
        trace,
        account,
        venueFor(account),
        request.instrument,
        { side: request.side, type: request.type as OrderType, qty, price, stopPrice, reduceOnly: false },
        'rejected',
        [result.rule ?? result.code],
        result.message,
      )
    }
    return result
  }

  const badSlice = () =>
    reject(
      'invalid',
      /*i18n*/ {
        id: 'execution.slice.invalid',
        message: '请检查算法参数、品种和数量步长。算法委托不能附带止盈止损或手动修改。',
      },
    )

  function canRebuild(order: Order) {
    return !order.slice
  }

  function checkReverse(accountId: string, instrument: string) {
    return checkRebuild(ordersOf(accountId).filter((o) => o.instrument === instrument && isLiveOrder(o)))
  }

  function checkRebuild(orders: readonly Order[]) {
    return orders.every(canRebuild) ? null : badSlice()
  }

  function validateSlice(request: OrderRequest, prepared: Prepared) {
    if (!request.slice) return null
    return (prepared.venue.id === 'okx' ||
      prepared.account.source === 'replay' ||
      prepared.account.paper?.market === 'crypto') &&
      !(prepared.venue.id === 'okx' && request.slice.kind === 'chase' && prepared.spec.kind === 'spot') &&
      (request.slice.kind !== 'close_chase' || request.reduceOnly === true) &&
      request.type === 'limit' &&
      prepared.tif === 'GTC' &&
      !prepared.takeProfit &&
      !prepared.stopLoss &&
      !prepared.ocoGroupId &&
      !prepared.closeOnTrigger &&
      !prepared.autoStop &&
      validSlice(prepared.qty, request.slice, prepared.spec, prepared.price)
      ? null
      : badSlice()
  }

  function placeChecked(request: OrderRequest, trace: HumanTrace): GatewayResult {
    const screened = screenOrder(request)
    if (!('prepared' in screened)) return screened
    const { prepared, reduceOnly } = screened
    const deferred = marginDeferred(prepared, request.side)
    const blocked = deferred ? null : marginBlockFor(prepared, request.side)
    if (blocked) return blocked
    const intentId = recordHumanIntent(
      trace,
      prepared.account,
      prepared.venue,
      prepared.spec.ref,
      {
        side: request.side,
        type: request.type,
        qty: prepared.qty,
        price: prepared.price,
        stopPrice: prepared.stopPrice,
        reduceOnly,
      },
      'allowed',
      [],
      null,
    )
    trace.intentId = intentId
    const result = submitAll(
      prepared,
      true,
      deferred,
      intentId === null ? undefined : { by: trace.by, intentId, clientId: null },
      reduceOnly ? exitOf(prepared.account, request.instrument, request.side) : undefined,
      false,
      request.slice
        ? newSlice(
            request.slice,
            prepared.qty,
            prepared.spec.qtyStep,
            prepared.venue.now(prepared.account) ?? wallNow(),
          )
        : undefined,
    )
    // 意图先记了「放行」，可场所同步拒了、没有生成委托：改成被拒并补原话，否则这条意图既没有单、订单表也看不到它
    if (!result.ok && intentId !== null)
      write({
        type: 'intent.update',
        updates: [
          {
            id: intentId,
            patch: { verdict: 'rejected', rulesHit: [result.rule ?? result.code], reason: result.message },
          },
        ],
      })
    return result
  }

  // ---- 引擎的下单意图（#1490，ADR 0042 第 1 条） ----
  // Nautilus 的下单策略把意图交给服务，服务调下面三个入口（place/amend/cancel 的 by 是 'engine'，并带实例编号、状态、额度）。
  // 检查顺序：交易锁 → 0021 账户限额 → 实例额度与状态（engine-intake.ts）→ 保证金。每张引擎的单在台账里记一条意图（by strategy，
  // 策略编号就是实例编号），放行的挂在单上，被拒的也记（verdict rejected，rulesHit 写命中的是哪一项）：复盘追得到是哪个实例、为什么没下。

  const instanceBlockMessage = (block: EngineBlock, call: EngineCall): Message => {
    switch (block.rule) {
      case 'reduce_only':
        return /*i18n*/ {
          id: 'execution.engine.reduceOnlyGrows',
          message: '这张单声明只减仓，可它会让实例的仓位变大或反向',
        }
      case 'instance_state': {
        if (call.state === 'no_account')
          return /*i18n*/ { id: 'execution.engine.noAccount', message: '引擎还没报账户，先不放行加仓' }
        const names: Record<string, Message> = {
          paused: /*i18n*/ { id: 'execution.engine.state.paused', message: '暂停' },
          risk_paused: /*i18n*/ { id: 'execution.engine.state.riskPaused', message: '风控暂停' },
          entries_stopped: /*i18n*/ { id: 'execution.engine.state.entriesStopped', message: '只停开仓' },
          stopped: /*i18n*/ { id: 'execution.engine.state.stopped', message: '已停' },
          error: /*i18n*/ { id: 'execution.engine.state.error', message: '出错' },
        }
        const state = call.state ?? ''
        return /*i18n*/ {
          id: 'execution.engine.stateBlocked',
          message: '实例{state}，只放行减仓单，这张单会加仓',
          values: {
            state: names[state] ?? (state || /*i18n*/ { id: 'execution.engine.state.unknown', message: '状态未知' }),
          },
        }
      }
      case 'max_position':
        return /*i18n*/ {
          id: 'execution.engine.maxPosition',
          message: '超过实例的最大仓位 {limit}：这张单（含挂着的同向单）成交后仓位会到 {value}',
          values: { limit: block.limit ?? '', value: block.value ?? '' },
        }
      case 'max_order_notional':
        return block.value === null
          ? /*i18n*/ {
              id: 'execution.engine.noPriceNotional',
              message: '没有价格，算不出单笔名义价值，核对不了实例的单笔名义上限 {limit}',
              values: { limit: block.limit ?? '' },
            }
          : /*i18n*/ {
              id: 'execution.engine.maxNotional',
              message: '超过实例的单笔名义上限 {limit}：这张单名义价值 {value}',
              values: { limit: block.limit ?? '', value: block.value ?? '' },
            }
      case 'instance':
        return /*i18n*/ { id: 'execution.engine.needsInstance', message: '引擎来的单要带实例编号' }
    }
  }

  const intentsOf = (accountId: string): Intent[] =>
    ledger.queryAll({ kind: 'intents', account: accountId }) as Intent[]

  function instanceOrders(accountId: string, instance: string): Order[] {
    return Array.from(ledger.strategies().book(accountId, instance)?.working.values() ?? []).filter(
      (order) => !isSliceChild(order),
    )
  }

  /**
   * engine 这张只减仓的单（价位是 next），跟同一实例挂着的 order 共不共用可平量：共用就不算 order 占了额度。
   * - 本机模拟策略：都共用，撮合每次成交前再按批次扣减。
   * - 外部引擎：市价平仓跟自己挂着的止盈止损共用，跟手动平仓一样；还在路上的市价单照样占量。
   *   止盈和止损互相共用，两张能各挂满；同一类的仍相加。靠场所执行只减仓，场所做不到的不共用。
   *   账户里还有别人的仓位时，场所只看账户净仓，止盈止损就不共用；市价平完剩下的由 sweepEngineExits 收。
   */
  function sharesExitRoom(
    account: Account,
    order: Order,
    engine: EngineCall | undefined,
    next: Pick<Order, 'price' | 'stopPrice'>,
  ): boolean {
    if (!engine?.reduceOnly || !order.reduceOnly) return false
    if (
      !ledger
        .strategies()
        .book(account.id, engine.instance ?? '')
        ?.working.has(order.id)
    )
      return false
    if (engine.paperStrategy) return account.source === 'paper'
    if (!venueFor(account)?.reduceOnly) return false
    // 交易所现货没有只减仓，卖单各自冻结币
    if (remote(account) && ensureSpec(order.instrument)?.allowShort === false) return false
    if ((order.price === null && order.stopPrice === null) || account.positionMode === 'hedge') return false
    if (next.price === null && next.stopPrice === null) return true
    return (next.stopPrice === null) !== (order.stopPrice === null) && ownsNet(account, order.instrument, engine)
  }

  /** 缩单被拒过的：等 sweepAgain 到点再缩，不跟着每条回报反复发。 */
  const refused = new Set<string>()
  function shrinkRefused(orderId: string, why?: string) {
    refused.add(orderId)
    sweepLater(orderId)
    log.error('execution', `策略的仓位少了，${orderId} 没缩成，稍后再缩${why ? `：${why}` : ''}`)
  }

  /** 实例在这个品种上的委托报的成交量，是不是都已经记成成交。 */
  function fillsBooked(accountId: string, instrument: string, instance: string): boolean {
    const booked = new Map<string, Dec>()
    for (const trade of ledger.queryAll({ kind: 'trades', account: accountId, instrument }) as Trade[])
      if (trade.orderId) booked.set(trade.orderId, (booked.get(trade.orderId) ?? ZERO).plus(trade.qty))
    for (const order of ledger.strategies().book(accountId, instance)?.orders.values() ?? [])
      if (order.instrument === instrument && dec(order.filledQty).gt(booked.get(order.id) ?? ZERO)) return false
    return true
  }

  /** 账户在这个品种上的净仓是不是全归这个实例。 */
  function ownsNet(account: Account, instrument: string, engine: EngineCall): boolean {
    const own = instanceNet(account, instrument, engine)
    const actual = dec(netQty(account.id, instrument))
    return own.times(actual).gt(0) && actual.abs().lte(own.abs())
  }

  /**
   * 账户里还有别人的仓位时，场所的只减仓拦不住引擎剩下的出场单平到别人的。成交以后按实例自己的净仓收：
   * 归零就撤，止盈、止损各自合计超过净仓的，从后挂的开始缩。仓位全归这个实例、或账户已经空了，由场所管。
   */
  function sweepEngineExits(accountId: string, instrument: string) {
    const account = accountOf(accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target || account.positionMode === 'hedge' || dec(netQty(accountId, instrument)).isZero()) return
    const instances = new Map<string, Order[]>()
    for (const order of ordersOf(accountId)) {
      if (!isLiveOrder(order) || order.instrument !== instrument || !order.reduceOnly) continue
      if (order.price === null && order.stopPrice === null) continue
      const owner = order.by === 'strategy' && !strategyLeg(order.clientId) ? intentOf(order)?.strategyId : undefined
      if (owner) instances.set(owner, [...(instances.get(owner) ?? []), order])
    }
    for (const [instance, live] of instances) {
      const engine: EngineCall = { instance }
      if (ownsNet(account, instrument, engine)) continue
      // 成交还没记全，净仓不准：等下一笔成交进来再看，不误撤还在护仓的止损
      if (remote(account) && !fillsBooked(accountId, instrument, instance)) continue
      const net = instanceNet(account, instrument, engine)
      const room = { limit: net.abs(), stop: net.abs() }
      for (const order of live) {
        const kind = order.stopPrice === null ? 'limit' : 'stop'
        const left = dec(order.qty).minus(order.filledQty)
        const closes = order.side === 'sell' ? net.gt(0) : net.lt(0)
        const keep = closes ? D.min(left, room[kind]) : ZERO
        room[kind] = room[kind].minus(keep)
        if (keep.eq(left)) {
          if (shrinking.delete(order.id)) {
            sweepAgain.delete(order.id)
            refused.delete(order.id)
          }
          continue
        }
        if (keep.isZero()) {
          if (sweeping.has(order.id)) continue
          sweeping.add(order.id)
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
          const result = cancelOrder(order, '策略的仓位已平，出场单撤销')
          if (!result.ok) {
            markStuck(order.id, messageText(result.message))
            sweepLater(order.id)
          }
          continue
        }
        const qty = canon(dec(order.filledQty).plus(keep))
        shrinking.add(order.id)
        // 上一次改单还没结果，或者刚被拒：到点再看，结果先到就先看
        if (amending.has(order.id) || target.amending?.(order.id)) {
          if (!sweepAgain.has(order.id)) sweepLater(order.id)
          continue
        }
        if (refused.has(order.id) && (sweepAgain.get(order.id)?.next ?? 0) > Date.now()) continue
        refused.delete(order.id)
        const spec = specOn(account, instrument)
        const checked = spec && rules.amend('protection', { target, account, spec }, order, { qty })
        if (!checked?.ok) continue
        const result = sendAmend(target, order.id, checked.value)
        if (!result.ok) shrinkRefused(order.id, messageText(result.message))
        else if (result.update) persist(result.update)
        else if (result.pending) sweepLater(order.id)
      }
    }
  }

  function instanceNet(account: Account, instrument: string, engine: EngineCall): Dec {
    const book = ledger.strategies().book(account.id, engine.instance ?? '')
    if (account.source !== 'paper' || !engine.paperStrategy) return book?.net.get(instrument) ?? ZERO
    const held = dec(book?.exposure.get(instrument)?.position.qty ?? '0')
    const actual = dec(netQty(account.id, instrument))
    if (held.times(actual).lte(0)) return ZERO
    return held.abs().lte(actual.abs()) ? held : actual
  }

  /** 记一条引擎单的意图；记不进去（请求本身有毛病）返回 null，不影响结果。 */
  function recordEngineIntent(
    account: Account,
    target: Venue | undefined,
    instrument: string,
    instance: string,
    request: IntentRequest,
    verdict: IntentVerdict,
    rulesHit: string[],
  ): string | null {
    const written = write({
      type: 'intent.add',
      account: account.id,
      intents: [
        {
          instrument,
          time: target?.now(account) ?? wallNow(),
          by: 'strategy',
          strategyId: instance,
          verdict,
          rulesHit,
          request,
          arrival: arrivalFor(target, account, instrument, target?.now(account) ?? wallNow()),
        },
      ],
    })
    return written.ok && written.ids ? (written.ids[0] ?? null) : null
  }

  /** 引擎的单被拒：能认出账户和品种的，记一条被拒的意图。 */
  function engineRejected(
    request: unknown,
    instance: string,
    result: GatewayResult,
    rule: string | null,
    reduceOnly: boolean,
  ): GatewayResult {
    if (result.ok || !isRecord(request)) return result
    const account = accountOf(request.account)
    const qty = normalize(request.qty)
    const price = request.price === undefined || request.price === null ? null : normalize(request.price)
    const stopPrice =
      request.stopPrice === undefined || request.stopPrice === null ? null : normalize(request.stopPrice)
    if (
      account &&
      typeof request.instrument === 'string' &&
      (request.side === 'buy' || request.side === 'sell') &&
      ['market', 'limit', 'stop', 'stop_limit'].includes(request.type as string) &&
      qty !== null
    )
      recordEngineIntent(
        account,
        venueFor(account),
        request.instrument,
        instance,
        { side: request.side, type: request.type as OrderType, qty, price, stopPrice, reduceOnly },
        'rejected',
        [rule ?? result.code],
      )
    return rule === null || result.ok ? result : { ...result, rule }
  }

  function placeEngine(request: OrderRequest, call: EngineCall | undefined): GatewayResult {
    const instance = call?.instance
    if (typeof instance !== 'string' || instance.length === 0)
      return reject('instance', instanceBlockMessage({ rule: 'instance', value: null, limit: null }, {}), 'instance')
    const given = call as EngineCall
    const engine = isRecord(request) && request.reduceOnly === true ? { ...given, reduceOnly: true } : given
    const fail = (result: GatewayResult, rule: string | null = null) =>
      engineRejected(request, instance, result, rule, engine.reduceOnly === true)
    // 同一个实例拿同一个引擎委托号再来一次（重试）：还是那张单，不重复下。只在这个实例名下找（#1495，跟改单、撤单的
    // engineOrderId 一个查法）：别的实例碰巧用了同一个委托号，不能拿到它的单、回 ok 而自己的单没下出去。
    if (engine.clientOrderId && isRecord(request) && typeof request.account === 'string') {
      const again = engineOrderId(request.account, instance, engine.clientOrderId)
      if (again !== null) return { ok: true, id: again }
    }
    if (isRecord(request)) {
      const account = accountOf(request.account)
      if (
        account &&
        account.archivedAt === null &&
        !venueFor(account) &&
        account.source !== 'manual' &&
        account.source !== 'import'
      )
        return fail(
          reject(
            'venue',
            /*i18n*/ {
              id: 'execution.venue.engineNoVenue',
              message: '这个账户的场所还没接：{source} 账户的引擎单暂时不能下',
              values: { source: account.source },
            },
          ),
          'venue',
        )
    }
    const screened = screenOrder(request, true, engine)
    if (!('prepared' in screened))
      return fail(
        screened,
        screened.ok ? null : screened.code === 'locked' ? 'lock' : screened.code === 'risk' ? 'account_limit' : null,
      )
    const { prepared, reduceOnly } = screened
    const { account, spec } = prepared
    // 实例额度与状态
    const mine = instanceOrders(account.id, instance)
    const facts = {
      side: request.side,
      qty: dec(prepared.qty),
      price: prepared.price ?? prepared.stopPrice ?? prepared.venue.lastPrice(account, spec.ref),
      contractSize: dec(spec.contractSize),
      net: instanceNet(account, spec.ref, engine),
      resting: restingSameSideQty(
        mine.filter((order) => !sharesExitRoom(account, order, engine, prepared)),
        account.id,
        spec.ref,
        request.side,
      ),
    }
    const blocked = checkEngineOrder(engine, facts)
    if (blocked)
      return fail(
        reject(
          blocked.rule === 'max_position' || blocked.rule === 'max_order_notional' ? 'budget' : 'instance',
          instanceBlockMessage(blocked, engine),
          blocked.rule,
        ),
        blocked.rule,
      )
    const deferred = marginDeferred(prepared, request.side)
    const margin = deferred ? null : marginBlockFor(prepared, request.side)
    if (margin) return fail(margin, 'margin')
    const intentId = recordEngineIntent(
      account,
      prepared.venue,
      spec.ref,
      instance,
      {
        side: request.side,
        type: request.type,
        qty: prepared.qty,
        price: prepared.price,
        stopPrice: prepared.stopPrice,
        reduceOnly,
      },
      'allowed',
      [],
    )
    if (intentId === null)
      return fail(
        reject('ledger', /*i18n*/ { id: 'execution.ledger.intentNotRecorded', message: '台账没有记下这条意图' }),
      )
    // 模拟撮合与订单、回执共用本机交易库。崩溃时一起回滚，避免留下未提交给场所的在途单。
    if (account.source === 'paper' && matching) matching.atomic = true
    return submitAll(
      prepared,
      false,
      deferred,
      {
        by: 'strategy',
        intentId,
        clientId: engine.clientOrderId ?? null,
        ...(account.source === 'paper' && engine.paperStrategy && reduceOnly && engine.protection
          ? { exit: { leg: engine.protection, protection: false } }
          : {}),
      },
      reduceOnly ? exitOf(account, request.instrument, request.side) : undefined,
    )
  }

  /** 引擎的委托号 → 台账里的委托号；只认这个实例名下的（别的实例、人下的单引擎碰不到）。 */
  function engineOrderId(accountId: string, instance: string, clientOrderId: string): string | null {
    const order = ledger.strategies().book(accountId, instance)?.clients.get(clientOrderId)
    return order && !isSliceChild(order) ? order.id : null
  }

  /**
   * 引擎下的单（意图 by 为 strategy、带引擎委托号）和它们的成交，按台账读，不另存（#1493）：服务据此给引擎推 order.update、order.fill。
   * 墓碑（已删的）不算。
   */
  function engineBook(instance?: string): { order: Order; instance: string; fills: Trade[] }[] {
    return structuredClone(
      ledger
        .strategies()
        .history(instance)
        .filter((row) => !isSliceChild(row.order)),
    )
  }

  /** 引擎改、撤的委托必须是这个实例名下的。 */
  function engineOwns(order: Order, call: EngineCall | undefined): GatewayResult | null {
    if (typeof call?.instance !== 'string' || call.instance.length === 0)
      return reject(
        'instance',
        /*i18n*/ { id: 'execution.engine.needsInstance', message: '引擎来的单要带实例编号' },
        'instance',
      )
    return ledger.strategies().book(order.accountId, call.instance)?.orders.has(order.id) && !isSliceChild(order)
      ? null
      : reject(
          'instance',
          /*i18n*/ {
            id: 'execution.engine.notOwnOrder',
            message: '这张订单不是实例 {instance} 下的',
            values: { instance: call.instance },
          },
          'instance',
        )
  }

  function amend(
    orderId: string,
    patch: {
      qty?: string
      price?: string
      stopPrice?: string
      triggerPxType?: TriggerPxType
    },
    by: By | 'engine',
    engine?: EngineCall,
    following = false,
  ): GatewayResult {
    if (by === 'engine') {
      const own = (() => {
        const found = orderOf(orderId)
        return found ? engineOwns(found, engine) : null
      })()
      if (own) return own
    } else if (!allowedBy(by)) return actorResult()
    const order = orderOf(orderId)
    const halted = stoppedFor(order?.accountId)
    if (halted) return halted
    if (order && !following && !canRebuild(order)) return badSlice()
    if (amending.has(orderId)) return amendPending()
    // 挂着的入场单上的止盈止损改价走 setBrackets（交易所侧那一对、代管的腿都在那里接）
    const parent = order ? bracketParentOf(order) : null
    if (order && parent && by !== 'engine' && patch.qty === undefined) {
      const price = patch.price ?? patch.stopPrice
      const key = legKeyOf(order)
      if (price !== undefined || patch.triggerPxType !== undefined)
        return setBrackets(
          parent.id,
          {
            ...(price === undefined ? {} : { [key]: price }),
            ...(patch.triggerPxType === undefined ? {} : { [`${key}Trigger`]: patch.triggerPxType }),
          },
          by,
        )
    }
    if (!order)
      return reject(
        lockEngaged() ? 'locked' : 'unknown',
        lockEngaged()
          ? /*i18n*/ { id: 'execution.lock.reduceOnly', message: '交易已锁定，只许减仓' }
          : /*i18n*/ { id: 'execution.unknown.order', message: '没有这张订单' },
      )
    const account = accountOf(order.accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    const target = venueFor(account)
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    if (!isLiveOrder(order))
      return reject(
        'ended',
        /*i18n*/ {
          id: 'execution.ended.cannotAmend',
          message: '这张订单已经{state}，不能改',
          values: { state: order.state },
        },
      )
    if (!target.knows(orderId))
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.venueLostOrder', message: '场所里没有这张订单（上一次页面留下的），撤掉它' },
      )
    const spec = specOn(account, order.instrument)
    if (!spec) return reject('unknown', /*i18n*/ { id: 'execution.unknown.instrumentShort', message: '不认得品种' })
    const clean: { qty?: string; price?: string; stopPrice?: string; triggerPxType?: TriggerPxType } = {}
    if (patch.triggerPxType !== undefined) {
      if (exitLegOf(order) === null && !isBracketLeg(order))
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.triggerOnlyLegs', message: '只有止盈止损单能选触发价类型' },
        )
      const type = triggerOf(target, patch.triggerPxType, 'triggerPxType')
      if (type !== null && typeof type === 'object') return type
      const autoError = autoAllowed(target, order.exit?.auto, order.stopPrice, type, account)
      if (autoError) return autoError
      clean.triggerPxType = type ?? 'last'
    }
    if (patch.qty !== undefined) {
      const qty = normalize(patch.qty)
      if (qty === null || !parseDec(qty)!.gt(0))
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.badQtyStep', message: 'qty 要是大于 0、符合数量步长的十进制字符串' },
        )
      if (
        account.source === 'paper' &&
        account.paper?.market === 'crypto' &&
        protectsPosition(account, order) &&
        !dec(qty).eq(order.qty)
      )
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.levels.pairQty', message: '请在分档保护中一起修改止盈止损数量' },
        )
      clean.qty = qty
    }
    for (const field of ['price', 'stopPrice'] as const) {
      if (patch[field] === undefined) continue
      const checked = priceOf(patch[field], field, spec)
      if (typeof checked !== 'string') return checked
      if (account.source === 'paper' && protectsPosition(account, order)) {
        const invalid = wrongExitSide(
          legKeyOf(order),
          order.side === 'sell',
          checked,
          target.lastPrice(account, order.instrument),
        )
        if (invalid) return invalid
      }
      clean[field] = checked
    }
    if (Object.keys(clean).length === 0)
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.nothingToAmend', message: '没有要改的' })
    const protection = exitLegOf(order) !== null || isBracketLeg(order)
    const clearing = !order.intentId && order.type === 'market' && order.comment === CLOSE_COMMENT
    const reduced = order.reduceOnly === true || intentOf(order)?.request.reduceOnly === true
    const checked = rules.amend(
      protection ? 'level' : 'amend',
      { target, account, spec },
      order,
      clean,
      protection ? undefined : exemptions(account, spec, clearing, reduced),
    )
    if (!checked.ok) return checked
    // 引擎改自己的出场单：跟下单一样，另一类出场单不占它的可平量（改价不换类，模拟策略照旧）
    const exiting =
      by === 'engine' && engine && !engine.paperStrategy && reduced ? { ...engine, reduceOnly: true } : undefined
    // 不加量就不会多平：后来账户里多了别人的仓位，也不挡它挪止损
    const grows = clean.qty !== undefined && dec(clean.qty).gt(order.qty)
    const shared = (other: Order) => exiting !== undefined && (!grows || sharesExitRoom(account, other, exiting, order))
    if (reduced && !protection && !clearing && clean.qty !== undefined && dec(clean.qty).gt(order.qty)) {
      const blocked = reduceOnlyBlock(
        {
          account,
          spec,
          price: clean.price ?? order.price,
          stopPrice: clean.stopPrice ?? order.stopPrice,
          qty: canon(dec(clean.qty ?? order.qty).minus(order.filledQty)),
          takeProfit: null,
          stopLoss: null,
        },
        order.side,
        order.id,
        exiting,
      )
      if (blocked) return blocked
    }
    if (lockEngaged()) {
      const gated = lockGate(
        classifyAmend(
          order,
          {
            qty: clean.qty === undefined ? undefined : dec(clean.qty),
            price: clean.price === undefined ? undefined : dec(clean.price),
            stopPrice: clean.stopPrice === undefined ? undefined : dec(clean.stopPrice),
          },
          reduced ? reducingNet(account, order.instrument, order.side) : dec(netQty(account.id, order.instrument)),
          restingSameSideQty(
            (reduced ? reductionOrders(account) : ordersOf(account.id)).filter((other) => !shared(other)),
            account.id,
            order.instrument,
            order.side,
            order.id,
          ),
        ),
      )
      if (gated) return gated
    }
    const left = dec(order.qty).minus(order.filledQty)
    const qty = clean.qty === undefined ? left : dec(clean.qty).minus(order.filledQty)
    const oldPrice = order.price ?? order.stopPrice
    const price = clean.price ?? order.price ?? clean.stopPrice ?? order.stopPrice
    // 改单不换方向，同一可平量下余量不增就不会由减仓变反手。合约乘数相同，只需比较余量乘参照价。
    const amended = {
      side: order.side,
      qty,
      price: price ?? target.lastPrice(account, order.instrument),
      withinOriginal:
        qty.lte(left) &&
        (price === oldPrice || (price !== null && oldPrice !== null && qty.times(price).lte(left.times(oldPrice)))),
    }
    if (by === 'engine' && engine && !protection) {
      const mine = instanceOrders(account.id, engine.instance ?? '')
      const grown = checkEngineOrder(engine, {
        ...amended,
        contractSize: dec(spec.contractSize),
        net: instanceNet(account, order.instrument, engine),
        resting: restingSameSideQty(
          mine.filter((other) => !shared(other)),
          account.id,
          order.instrument,
          order.side,
          order.id,
        ),
        shrinking: qty.lt(left) && clean.price === undefined && clean.stopPrice === undefined,
      })
      if (grown)
        return reject(
          grown.rule === 'max_position' || grown.rule === 'max_order_notional' ? 'budget' : 'instance',
          instanceBlockMessage(grown, engine),
          grown.rule,
        )
    }
    const blocked = guard.check(account, {
      ...amended,
      instrument: order.instrument,
      spec,
      ownId: order.id,
      reducing: protection || clearing || reduced,
    })
    if (blocked) return blocked
    // 改量、改价之后这张单要押的保证金变了：把它换成改后的样子再查一遍（出场单不占保证金，不查）
    if (exitLegOf(order) === null && !(order.closeOnTrigger && !remote(account) && hasMargin(spec))) {
      const short = marginBlock(
        account,
        spec,
        {
          side: order.side,
          qty: canon(qty),
          price,
          limit: order.type === 'limit',
        },
        { dropOrder: order.id },
      )
      if (short) return short
    }
    const result = sendAmend(target, orderId, checked.value)
    if (!result.ok) return reject(result.code, result.message)
    if (result.update) persist(result.update)
    return { ok: true, id: orderId }
  }

  function cancel(
    orderId: string,
    by: By | 'engine',
    engine?: EngineCall,
    replacingOrder = false,
    /** 这一次一起撤的（全撤）：同一张单上的另一条腿也在里面，就整张撤。 */
    together?: ReadonlySet<string>,
  ): GatewayResult {
    if (by !== 'engine' && !allowedBy(by)) return actorResult()
    const order = orderOf(orderId)
    const halted = stoppedFor(order?.accountId)
    if (halted) return halted
    if (!order) return reject('unknown', /*i18n*/ { id: 'execution.unknown.order', message: '没有这张订单' })
    if (replacingOrder && !canRebuild(order)) return badSlice()
    if (by === 'engine') {
      const own = engineOwns(order, engine)
      if (own) return own
    } else {
      const parent = bracketParentOf(order)
      if (parent) return setBrackets(parent.id, { [legKeyOf(order)]: null }, by)
      const other = pairedLeg(order)
      if (other && !together?.has(other.id)) return dropLeg(order, other)
    }
    // 撤止损是把保护拿掉，锁着时拒；撤入场单、止盈单放行。止盈和止损绑成一项的，撤止盈会连止损一起撤掉，按撤止损算
    const gated = opensOnly(order) ? null : lockGate(takesStopAlong(order) ? 'increase' : classifyCancel(order))
    if (gated) return gated
    return cancelOrder(order)
  }

  /** 仓位的止盈和止损在 OKX 是同一张单：这张的另一条腿，还挂着才算。 */
  function pairedLeg(order: Order): Order | undefined {
    const group = order.exchangeOrderId
    const account = accountOf(order.accountId)
    if (account?.external?.provider !== 'okx' || !group?.startsWith('bracket:') || !isLiveOrder(order)) return undefined
    // 没有仓位了，剩下的整张撤掉就好；双向持仓的净数量可能是 0，不能这么看
    if (account.positionMode !== 'hedge' && dec(netQty(account.id, order.instrument)).isZero()) return undefined
    return ordersOf(order.accountId).find(
      (item) => item.id !== order.id && item.exchangeOrderId === group && isLiveOrder(item),
    )
  }

  /** 只撤一条腿（#3600）：直接撤会把整张撤掉，另一边跟着没了。先把要留的按原样另挂一张，挂上了再撤旧的；做不到就拒。 */
  function dropLeg(order: Order, keep: Order): GatewayResult {
    // 锁着时不冒换单的险：撤止盈也按撤止损拒
    const gated = lockGate(takesStopAlong(order) ? 'increase' : classifyCancel(order))
    if (gated) return gated
    const { instrument } = order
    const account = accountOf(order.accountId)!
    const target = venueFor(account)
    const spec = specOn(account, instrument)
    if (!target || !spec)
      return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    if (protectionBusy(account.id, instrument))
      return reject('venue', /*i18n*/ { id: 'execution.levels.busy', message: '正在换档，请等场所确认' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    // 现货的币被这张单冻结着，挂不上第二张；双向持仓另挂时认不出是哪条腿的
    if (spec.kind !== 'linear' || account.positionMode === 'hedge')
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.pairOneSide',
          message: 'OKX 上这个止盈和止损是同一张单，撤一边会连另一边一起撤掉，所以没有撤。要都撤掉，请用「全部撤单」',
        },
      )
    const held = dec(netQty(account.id, instrument))
    const key = legKeyOf(keep)
    const row = rules.submit(
      'level',
      { account, target, spec },
      {
        instrument,
        side: keep.side,
        type: keep.type,
        qty: canon(D.min(dec(keep.qty).minus(keep.filledQty), held.abs())),
        price: keep.price,
        stopPrice: keep.stopPrice,
      },
    )
    if (!row.ok) return row
    const input: PositionProtection = {
      [`${key}Trigger`]: keep.triggerPxType,
      ...(keep.exit?.watchMode ? { watchMode: keep.exit.watchMode } : {}),
    }
    const locked = lockEngaged()
    return replaceExits(
      account,
      target,
      instrument,
      [order, keep],
      [() => submitGroup(account, target, [{ key, order: row.value }], input, keep.exit ?? {})],
      () => held.eq(netQty(account.id, instrument)) && target.check(account).ok && lockEngaged() === locked,
    )
  }

  /** 交易所把随单的止盈止损挂成同一项（OKX 的 OCO）：撤其中一张就是撤整项。撤这张会不会带走一张还挂着的止损。 */
  function takesStopAlong(order: Order): boolean {
    const account = accountOf(order.accountId)
    if (!account || !venueFor(account)?.nativeBracket || !order.exchangeOrderId?.startsWith('bracket:')) return false
    return ordersOf(order.accountId).some(
      (item) =>
        item.id !== order.id &&
        item.exchangeOrderId === order.exchangeOrderId &&
        isLiveOrder(item) &&
        legKeyOf(item) === 'stopLoss',
    )
  }

  /** 不能做空的品种（现货、A 股）没有空仓，买单只会开仓、加仓：护不了什么，标了只减仓也一样。 */
  const opensOnly = (order: Order): boolean =>
    order.side === 'buy' && ensureSpec(order.instrument)?.allowShort === false

  const intentOf = (order: Order): Intent | undefined =>
    order.intentId ? intentsOf(order.accountId).find((item) => item.id === order.intentId) : undefined

  /**
   * 这张单只会减仓吗。true 是确定的；false 是下单时就没标；undefined 是台账里看不出来（在交易所那边下的、旧来源的单，
   * 交给 OKX 随单挂的止盈止损：文档没写它触发后是不是只减仓；场所不执行只减仓标记的）。
   */
  function reduceOnlyOf(order: Order): boolean | undefined {
    // 不能做空的品种（现货、A 股）卖出只会减仓
    if (order.side === 'sell' && ensureSpec(order.instrument)?.allowShort === false) return true
    if (opensOnly(order)) return false
    const account = accountOf(order.accountId)
    const venue = account && venueFor(account)
    if (venue && !venue.reduceOnly) return undefined
    if (order.closeOnTrigger && account && !remote(account)) return true
    if (exitLegOf(order)?.protection) return true
    if (bracketEntryOf(order) !== null)
      return !order.exchangeOrderId?.startsWith('bracket:') ||
        account?.source === 'paper' ||
        account?.source === 'replay'
        ? true
        : undefined
    // 平仓单没有意图，只减仓记在委托上
    return order.reduceOnly === true ? true : intentOf(order)?.request.reduceOnly
  }

  /**
   * 这张挂单可能护着仓位吗：急停、锁着时的全撤都不撤它（#1991）。只有确定是开仓、加仓的才不是；判断不清的算是，因为成交回报可能还没到，
   * 台账里的仓位和挂单都可能是旧的，撤错一张止损比多留一张条件单糟。
   */
  function mayProtect(order: Order): boolean {
    if (opensOnly(order)) return false
    if (exitLegOf(order) !== null || bracketEntryOf(order) !== null || order.exchangeOrderId?.startsWith('oco:'))
      return true
    const reduceOnly = reduceOnlyOf(order)
    if (reduceOnly === true || order.reduceOnly || intentOf(order)?.request.reduceOnly) return true
    if (order.type !== 'stop' && order.type !== 'stop_limit') return false
    // 双向持仓里没标只减仓的单开的是另一条腿，护不了这一条
    if (accountOf(order.accountId)?.positionMode === 'hedge') return reduceOnly === undefined
    const net = dec(netQty(order.accountId, order.instrument))
    const guarded = order.side === 'sell' ? net : net.negated()
    if (guarded.gt(0)) return true
    const live = ordersOf(order.accountId).filter((item) => isLiveOrder(item) && item.instrument === order.instrument)
    // 本机撮合（模拟盘、回放）成交当场就进台账，没有迟到的回报：没护着仓位的就是开仓、加仓的单
    const source = accountOf(order.accountId)?.source
    if (source === 'paper' || source === 'replay') return false
    // 自己带着止盈止损的是入场单
    if (live.some((item) => bracketEntryOf(item) === order.id)) return false
    // 方向和台账里的仓位相同：反方向的挂单要是已经成交、只是回报没到，仓位就翻过来了，这张正护着它
    const flipped = live
      .filter((item) => item.side !== order.side && reduceOnlyOf(item) !== true)
      .reduce((sum, item) => sum.plus(dec(item.qty).minus(item.filledQty)), guarded)
    return guarded.isZero() || flipped.gt(0)
  }

  /** 撤一张委托，不看锁和来源：锁拦的是用户发起的操作，结束回放交易、保护单跟着持仓走时的收尾不受它管。 */
  function cancelOrder(order: Order, why?: string, save = persist): GatewayResult {
    const halted = stoppedFor(order.accountId)
    if (halted) return halted
    if (!isLiveOrder(order))
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.orderEnded', message: '这张订单已经{state}', values: { state: order.state } },
      )
    const account = accountOf(order.accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target)
      return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
    if (exits.isStaged(order.id)) return exits.dropStaged(order.id, why ?? '已撤销')
    const result = target.cancel(order.id, why)
    if (result === null) {
      // 场所不认得：绑的那一段回放已经不在了（刷新页面、退出回放留下的挂单）。绑的回放确实在、场所却不认得，不能替场所撒谎。
      if (target.check(account).ok)
        return reject('unknown', /*i18n*/ { id: 'execution.unknown.venueNoOrder', message: '场所里没有这张订单' })
      write({
        type: 'order.update',
        updates: [
          {
            id: order.id,
            patch: {
              state: 'canceled',
              endedAt: account.replay?.lastTime ?? order.createdAt,
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
              comment: why ?? '已撤销',
            },
          },
        ],
      })
      return { ok: true, id: order.id }
    }
    if (!result.ok) return reject(result.code, result.message)
    if (result.update) save(result.update)
    return { ok: true, id: order.id, ...(result.pending ? { pending: true as const } : {}) }
  }

  /**
   * 撤这个账户（这个品种）的挂单。filter 照 ATAS Chart Trader 的 Cancel Bids / Cancel Asks（按方向）与热键 Cancel limit / Cancel stop
   * （按类型；stop 含止损限价），help.atas.net chart-trader-for-classical-markets 与 Trading with Hotkeys（#1732 调研第 36、38 行）；不给是全撤。
   */
  function cancelAll(
    accountId: string,
    instrument: string | undefined,
    by: By,
    filter: CancelFilter = {},
  ): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const halted = stoppedFor(accountId)
    if (halted) return halted
    const live = ordersOf(accountId).filter(
      (order) =>
        isLiveOrder(order) &&
        (!instrument || order.instrument === instrument) &&
        (!filter.side || order.side === filter.side) &&
        (!filter.kind ||
          (filter.kind === 'limit' ? order.type === 'limit' : order.type === 'stop' || order.type === 'stop_limit')) &&
        (!filter.orders || filter.orders.includes(order.id)),
    )
    // 锁着时跟急停一样：可能护着仓位的不撤。先全部判完再撤，撤掉一张不改别的张的结论
    const kept = new Set(lockEngaged() ? live.filter((order) => mayProtect(order)).map((order) => order.id) : [])
    const refused = new Set<string>()
    const going = new Set(live.filter((order) => !kept.has(order.id)).map((order) => order.id))
    for (const id of going) if (!cancel(id, by, undefined, false, going).ok) refused.add(id)
    // 每一张的下场以撤完后的台账为准：发给交易所还没回话的是待确认，不算已撤
    const counts = { canceled: 0, requested: 0, failed: 0, kept: 0 }
    for (const { id } of live) {
      const order = orderOf(id)
      if (!order) continue
      if (order.state === 'canceled' || order.state === 'expired') counts.canceled += 1
      else if (isLiveOrder(order)) counts[kept.has(id) ? 'kept' : refused.has(id) ? 'failed' : 'requested'] += 1
    }
    return {
      ok: true,
      counts,
      message: /*i18n*/ {
        id: 'execution.cancelAll.done',
        message: '撤了 {canceled} 张{requested}{failed}{kept}',
        values: {
          canceled: counts.canceled,
          requested:
            counts.requested > 0
              ? /*i18n*/ {
                  id: 'execution.cancelAll.requested',
                  message: '，{requested} 张等交易所确认',
                  values: { requested: counts.requested },
                }
              : '',
          failed:
            counts.failed > 0
              ? /*i18n*/ {
                  id: 'execution.cancelAll.failed',
                  message: '，{failed} 张没撤成',
                  values: { failed: counts.failed },
                }
              : '',
          kept:
            counts.kept > 0
              ? /*i18n*/ {
                  id: 'execution.cancelAll.keptProtection',
                  message: '，{kept} 张保护单因交易锁定没撤',
                  values: { kept: counts.kept },
                }
              : '',
        },
      },
    }
  }

  /**
   * 平仓数量向下取整到品种的数量步长（#407 跟进）：现货买入扣币种手续费后，持仓是 0.00099899001 这种比步长更细的数，
   * 原样发出去交易所会拒「不是步长的整数倍」。步长是 0（不校验）的品种不动；不足一个步长的零头平不了，当作没有仓位。
   */
  function floorToStep(qty: Dec, instrument: string, accountId: string): Dec {
    const account = accountOf(accountId)
    const spec = specOn(account, instrument)
    // 带最小量的规格：模拟盘、回放收得下带零头的全平，交易所收不下，照样要取整
    const exact = account?.paper?.market === 'ashare' || (account && allowsExactClose(account, 'sell', true, false))
    if (spec?.minQty !== undefined && exact) return qty
    const step = dec(spec?.qtyStep ?? '0')
    if (!step.gt(0)) return qty
    const floored = floorQuantity(qty.abs(), step, spec?.minQty === undefined ? step : dec(spec.minQty))
    return qty.isNegative() ? floored.negated() : floored
  }

  /**
   * 模拟盘、回放平仓前撤挂单：只减仓的止盈止损留着；别的都撤，挤在一起成交会开出反向仓。先撤止损再平的话，平仓单迟迟不成交时
   * 仓位就没有保护。留下的等仓位真的平了由场所撤（replay-venue.ts 的 dropOrphans）。
   */
  function clearForClose(account: Account, instrument: string): PlanStep[] {
    const kept = new Set(guardsOf(account.id, instrument).map((order) => order.id))
    return [...restingOn(account, instrument)]
      .flatMap((id) => {
        const order = orderOf(id)!
        if (kept.has(id)) return []
        return [cancelStep(order)]
      })
      .sort((a, b) => Number(!!orderOf(b.id!)?.parentId) - Number(!!orderOf(a.id!)?.parentId))
  }

  /**
   * 平仓（TradingView 的叉号、ATAS 的 Flatten）：用市价单平掉持仓，这个品种的挂单都撤掉（交易所账户等仓位没了才撤）；
   * 反手是平掉再反向开同样多。seen 是刚从交易所读到的仓位：给了就按它平，不看台账（台账可能正好是错的）。
   */
  function close(
    accountId: string,
    instrument: string,
    by: By,
    reverse = false,
    seen?: readonly SeenPosition[],
    opts?: ClosePositionOptions,
  ): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const halted = stoppedFor(accountId)
    if (halted) return halted
    // 平仓永远是减少；反手平掉再反向开，反向开的那一半是增加
    if (reverse) {
      const gated = lockGate('increase')
      if (gated) return gated
    }
    const account = accountOf(accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    if (reverse) {
      const blocked = checkReverse(accountId, instrument)
      if (blocked) return blocked
    }
    if (seen ? seen.length > 1 || seen.some((row) => row.leg !== 'net') : account.positionMode === 'hedge')
      return closeLegs(account, instrument, reverse, seen)
    const held = floorToStep(dec(seen ? (seen[0]?.qty ?? '0') : netQty(accountId, instrument)), instrument, accountId)
    if (!reverse && remote(account)) {
      const stopped = exits.stay(accountId, instrument)
      if (held.isZero()) {
        // 反手已经平掉、还没反向开：不开了就是平好了
        if (stopped) return { ok: true }
        // 反向开的那张已经发出去：不能说没有仓位，等它有了结果再平
        const pending = exits.busy(accountId, instrument, true)
        if (pending) return pending
      }
    }
    // 模拟盘、回放的反手是一张双倍的市价单：正好成交到空仓时点平仓，把剩下的撤掉就停在空仓
    if (!reverse && held.isZero() && !remote(account)) {
      const rest = ordersOf(accountId).find(
        (order) =>
          order.instrument === instrument &&
          order.type === 'market' &&
          order.state === 'partial' &&
          order.reduceOnly !== true,
      )
      if (rest) return cancelOrder(rest)
    }
    if (held.isZero())
      return reject(
        'position',
        /*i18n*/ { id: 'execution.position.none', message: '{instrument} 没有仓位', values: { instrument } },
      )
    const spot = remote(account) && ensureSpec(instrument)?.kind === 'spot'
    if (reverse && (spot || ensureSpec(instrument)?.allowShort === false))
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.position.noReverseShort',
          message: '{instrument} 不能做空，没有反手',
          values: { instrument },
        },
      )
    const side: Side = held.gt(0) ? 'sell' : 'buy'
    // 反手 = 平掉再反向开同样多：反向开的那一半是加仓，要过风控；单纯平仓永远放行。
    if (reverse) {
      const spec = ensureSpec(instrument)
      const target = venueFor(account)
      const blocked =
        spec && target
          ? guard.check(account, {
              instrument,
              side,
              qty: held.abs().times(2),
              price: target.lastPrice(account, instrument),
              spec,
            })
          : null
      if (blocked) return blocked
      // 反手要押的是反向多出来的那部分；这个品种的挂单马上会撤掉，不占额度
      const short =
        spec &&
        marginBlock(
          account,
          spec,
          { side, qty: canon(held.abs().times(2)), price: target ? target.lastPrice(account, instrument) : null },
          { dropOrdersOn: instrument },
        )
      if (short) return short
    }
    if (remote(account))
      return spot
        ? closeSpot(account, instrument, held)
        : closeAtVenue(account, instrument, held, reverse, seen?.[0], opts)
    const request = {
      account: accountId,
      instrument,
      side,
      type: 'market' as const,
      qty: canon(reverse ? held.abs().times(2) : held.abs()),
      comment: reverse ? REVERSE_COMMENT : CLOSE_COMMENT,
      ...(reverse ? {} : { reduceOnly: true }),
    }
    // 先看能不能平（A 股当天买的卖不了），再撤普通挂单：平不了的话原来的止损要留着
    const prepared = prepare(request, true)
    if (!('account' in prepared)) return prepared
    return runPlan(prepared.venue, [
      ...(opts?.autoCancel === false ? [] : clearForClose(account, instrument)),
      {
        kind: reverse ? 'reverse' : 'close',
        run: () =>
          submitAll(
            prepared,
            false,
            reverse && marginDeferred(prepared, side),
            undefined,
            reverse ? undefined : { leg: null },
            reverse,
          ),
      },
    ])
  }

  /**
   * 交易所合约账户的平仓、反手：直接发只减仓的市价单，不等别的单。只减仓由交易所保证不反向；没成的话止盈止损和别的保护都还在。
   * 只有跟平仓同方向、没勾只减仓的普通限价单先发撤单（不等确认、不挂回）：它不是保护，平仓成交以后、撤掉之前要是成交了，会开出反向仓。
   * OKX 单向、双向持仓都一样：市价单排在最前，挂着的只减仓限价单超出仓位的部分由 OKX 自己减量或撤掉，不拒新单；没勾只减仓的留着；
   * 止盈止损没触发前不占可平量（帮助中心 Basic order types 的 Reduce-only order 一节，2026-12-26 读）。
   */
  function closeAtVenue(
    account: Account,
    instrument: string,
    held: Dec,
    reverse: boolean,
    book?: SeenPosition,
    opts?: ClosePositionOptions,
  ): GatewayResult {
    if (reverse) {
      const pending = exits.busy(account.id, instrument, true)
      if (pending) return pending
    }
    const side: Side = held.gt(0) ? 'sell' : 'buy'
    const mark: Closing = {
      ids: book?.hanging ? new Set(book.hanging) : restingOn(account, instrument),
      closeIds: [],
      side,
      told: false,
      cleared: new Map(book?.cleared),
    }
    const target = venueFor(account)
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    closing.set(`${account.id}|${instrument}`, mark)
    const plan = opts?.autoCancel !== false && !book?.hanging ? clearFlipping(account, mark, side) : []
    const sent = sendClose(
      account,
      instrument,
      side,
      held,
      { leg: null, marginMode: book?.marginMode },
      plan,
      reverse
        ? (closeId) =>
            exits.reverse(account, target, closeId, REVERSE_COMMENT, {
              ...(book?.marginMode ? { marginMode: book.marginMode } : {}),
              ...(book?.shared ? { shared: true } : {}),
              ...(book?.hanging ? { hanging: book.hanging } : {}),
            })
        : undefined,
    )
    if (!sent.ok) {
      closing.delete(`${account.id}|${instrument}`)
      const orders = clearedOf(mark)
      if (!orders || sent.partial) return sent
      return reject(
        sent.code,
        /*i18n*/ {
          id: 'execution.position.closeRefusedCleared',
          message: '{why}（平仓前先撤了挂单，没有挂回：{orders}）',
          values: { why: sent.message, orders },
        },
      )
    }
    mark.closeIds.push(sent.id!)
    return sent
  }

  /** 平仓以前撤跟它同方向、没勾只减仓的普通限价单，记进 mark.cleared。 */
  function clearFlipping(account: Account, mark: Closing, side: Side): PlanStep[] {
    const steps: PlanStep[] = []
    const cleared = (mark.cleared ??= new Map())
    for (const order of ordersOf(account.id)) {
      if (!mark.ids.has(order.id) || cleared.has(order.id) || order.type !== 'limit' || order.side !== side) continue
      if (reduceOnlyOf(order) || exitLegOf(order) || bracketEntryOf(order) !== null) continue
      // 先记再撤：同步的结果会再进来
      steps.push({
        kind: 'cancel',
        id: order.id,
        run: () => {
          const result = cancelOrder(order)
          if (result.ok) cleared.set(order.id, `${canon(dec(order.qty).minus(order.filledQty))} @ ${order.price}`)
          return result
        },
      })
    }
    return steps
  }

  /** 交易所现货平仓：每张挂着的卖单都占着币，先撤它们再卖（venue-exits.ts）；ids 是只撤其中哪几张。能不能发在撤之前查。 */
  function closeSpot(account: Account, instrument: string, held: Dec, ids?: readonly string[]): GatewayResult {
    const pending = exits.busy(account.id, instrument, false)
    if (pending) return pending
    const target = venueFor(account)
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    const order = { instrument, side: 'sell' as const, qty: canon(held), type: 'market' as const, price: null }
    const valid = rules.beforeRelease(target, account, order)
    if (valid && !valid.ok) return reject(valid.code, valid.message)
    const occupying = sellReservation(
      ordersOf(account.id),
      account.id,
      instrument,
      (item) => isLiveOrder(item) && (!ids || ids.includes(item.id)),
    ).orders
    const blocked = checkRebuild(occupying)
    if (blocked) return blocked
    const mark: Closing = {
      ids: ids ? new Set(ids) : restingOn(account, instrument),
      closeIds: [],
      side: 'sell',
      told: true,
    }
    closing.set(`${account.id}|${instrument}`, mark)
    const sent = exits.sell(account, target, instrument, occupying, held, CLOSE_COMMENT, ids !== undefined)
    if (sent.ok) mark.closeIds.push(sent.id!)
    else closing.delete(`${account.id}|${instrument}`)
    return sent
  }

  /** 交易所现货：卖人确认过的数量，先撤人确认过的那几张卖单（ids）。 */
  function sellSpot(accountId: string, instrument: string, by: By, qty: string, ids: readonly string[]): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const account = accountOf(accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    ensureSpec(instrument)
    return closeSpot(account, instrument, dec(qty), ids)
  }

  /** 这个品种现在挂着的单。 */
  const restingOn = (account: Account, instrument: string) =>
    new Set(
      ordersOf(account.id).flatMap((order) =>
        isLiveOrder(order) && order.instrument === instrument ? [order.id] : [],
      ),
    )

  /** 发一张只减仓的市价单；leg 是双向持仓要平的那条腿，marginMode 是那份仓位的保证金模式。 */
  function sendClose(
    account: Account,
    instrument: string,
    side: Side,
    qty: Dec,
    exit: { leg: 'long' | 'short' | null; marginMode?: MarginMode | undefined },
    /** 检查都过了、发出去之前做的事。 */
    before: PlanStep[] = [],
    reverse?: (closeId: string) => string | null,
  ): GatewayResult {
    const prepared = prepare({
      account: account.id,
      instrument,
      side,
      type: 'market',
      qty: canon(qty.abs()),
      reduceOnly: true,
      comment: CLOSE_COMMENT,
    })
    if (!('account' in prepared)) return prepared
    let closeId: string
    const steps: PlanStep[] = [
      ...before,
      {
        kind: 'close',
        run: () => {
          const sent = submitAll(prepared, false, false, undefined, exit)
          if (sent.ok) closeId = sent.id!
          return sent
        },
      },
    ]
    if (reverse)
      steps.push({
        kind: 'reverse',
        run: () => {
          const openId = reverse(closeId)
          return openId === null
            ? reject('ledger', /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' })
            : { ok: true, id: closeId, ids: [closeId, openId] }
        },
      })
    return runPlan(prepared.venue, steps)
  }

  /**
   * 一个品种有几份仓位的平仓：双向持仓的多、空两条腿，同一个合约的全仓和逐仓。每份各发一张，一份发不出去不挡别的，没平掉的逐个写明。
   * 双向持仓账户（#407 第 5 条）：多、空两条腿各发一张只减仓的市价单，作用在自己那条腿上（平多 = sell + long，平空 = buy + short），
   * 所以平多永远不会开出空仓。双向持仓没有「反手」：平掉一边再另开一边是两个动作，让用户自己下。
   */
  function closeLegs(
    account: Account,
    instrument: string,
    reverse: boolean,
    seen?: readonly SeenPosition[],
  ): GatewayResult {
    if (reverse)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.position.hedgeNoReverse',
          message: '双向持仓账户没有反手：先平掉这一边，再另开另一边',
        },
      )
    const held = (
      seen ??
      ledger
        .derive()
        .positions(account.id)
        .flatMap((row): SeenPosition[] =>
          row.instrument === instrument && (row.leg === 'long' || row.leg === 'short')
            ? [{ leg: row.leg, qty: row.qty }]
            : [],
        )
    ).filter((row) => !floorToStep(dec(row.qty), instrument, account.id).isZero())
    if (held.length === 0)
      return reject(
        'position',
        /*i18n*/ { id: 'execution.position.none', message: '{instrument} 没有仓位', values: { instrument } },
      )
    const mark: Closing = {
      ids: seen ? new Set(seen.flatMap((row) => row.hanging ?? [])) : restingOn(account, instrument),
      closeIds: [],
      side: null,
      told: true,
      cleared: new Map(seen?.flatMap((row) => row.cleared ?? [])),
    }
    closing.set(`${account.id}|${instrument}`, mark)
    const target = venueFor(account)!
    const results: GatewayResult[] = []
    const steps = held.map((row): PlanStep => ({
      kind: 'close',
      run: () => {
        const qty = floorToStep(dec(row.qty), instrument, account.id)
        const leg = row.leg === 'net' ? null : row.leg
        const side: Side = (leg === null ? qty.gt(0) : leg === 'long') ? 'sell' : 'buy'
        const sent = sendClose(
          account,
          instrument,
          side,
          qty,
          { leg, marginMode: row.marginMode },
          leg === null && !row.hanging ? clearFlipping(account, mark, side) : [],
        )
        if (sent.ok) mark.closeIds.push(sent.id!)
        results.push(sent)
        return sent
      },
    }))
    if (remote(account)) {
      for (const step of steps) runPlan(target, [step])
      if (!mark.closeIds.length) closing.delete(`${account.id}|${instrument}`)
      return closedEach(held, results)
    }
    const outcome = runPlan(target, steps)
    if (!outcome.ok || !mark.closeIds.length) closing.delete(`${account.id}|${instrument}`)
    return outcome.ok ? closedEach(held, results) : outcome
  }

  /**
   * 全平（ATAS 的 Flatten、仓位簿分组行的「平仓」）：一次平掉一批（账户，品种）的持仓，每一条各自走 close
   * （撤这个品种的挂单、市价平）。锁和调用方只在最前面查一次；某一条平不掉（没有持仓、回放结束……）不影响别的，
   * 每条的结果都在 legs 里，界面据此告诉用户哪几条没平。同一条重复给只平一次。
   */
  function flatten(targets: readonly { accountId: string; instrument: string }[], by: By): FlattenResult {
    if (!allowedBy(by)) return { ...actorResult(), legs: [] }
    const seen = new Set<string>()
    const unique = targets.filter((target) => {
      const key = `${target.accountId}\u0000${target.instrument}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (unique.length === 0)
      return {
        ...reject('invalid', /*i18n*/ { id: 'execution.position.nothingToClose', message: '没有要平的仓位' }),
        legs: [],
      }
    const legs = unique.map((target): FlattenLeg => {
      const result = command(target.accountId, () => close(target.accountId, target.instrument, by))
      return {
        ...target,
        ok: result.ok,
        message: result.ok ? /*i18n*/ { id: 'execution.position.closed', message: '已平仓' } : result.message,
      }
    })
    return flattened(legs)
  }

  // ---- Agent 的待确认订单 ----

  function submitPending(request: OrderRequest, note: string, agent: string): GatewayResult {
    const halted = stoppedFor(request?.account)
    if (halted) return halted
    const screened = screenOrder(request)
    if (!('prepared' in screened)) return screened
    const { prepared } = screened
    sweepPending()
    const blocked = marginDeferred(prepared, request.side) ? null : marginBlockFor(prepared, request.side)
    if (blocked) return blocked
    if (typeof note !== 'string' || note.length > MAX_COMMENT)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.noteTooLong',
          message: '理由不超过 {MAX_COMMENT} 字',
          values: { MAX_COMMENT },
        },
      )
    if (store.state.pending.filter((item) => item.state === 'pending').length >= MAX_PENDING)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.tooManyPending',
          message: '待确认的订单最多 {MAX_PENDING} 张，先处理掉一些',
          values: { MAX_PENDING },
        },
      )
    const id = `p-${newId().slice(0, 8)}`
    const item: PendingOrder = {
      id,
      request: structuredClone(request),
      note,
      agent,
      submittedAt: wallNow(),
      state: 'pending',
      outcome: '',
    }
    bump({ pending: [...store.state.pending, item].slice(-MAX_PENDING * 2) })
    log.info('execution', `Agent 提交了一张待确认的订单（${id}）：${request.side} ${request.qty} ${request.instrument}`)
    return {
      ok: true,
      id,
      message: /*i18n*/ { id: 'execution.pending.submittedOrder', message: '已提交，等人确认后才会下单' },
    }
  }

  const resolvePending = (id: string, patch: Pick<PendingBase, 'state' | 'outcome'>) =>
    bump({
      pending: store.state.pending.map((item): PendingExecution => (item.id === id ? { ...item, ...patch } : item)),
    })

  /** Agent 提交一次改杠杆 / 改保证金模式：先校验一遍（不写），放进待确认队列，人接受了才真改（决策记录 0026）。 */
  function submitPendingMargin(change: MarginChange, note: string, agent: string): GatewayResult {
    const gated = lockGate(marginExposure(change))
    if (gated) return gated
    sweepPending()
    const checked = changeMargin(change, false)
    if (!checked.ok) return checked
    if (typeof note !== 'string' || note.length > MAX_COMMENT)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.noteTooLong',
          message: '理由不超过 {MAX_COMMENT} 字',
          values: { MAX_COMMENT },
        },
      )
    if (store.state.pending.filter((item) => item.state === 'pending').length >= MAX_PENDING)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.tooManyPending',
          message: '待确认的订单最多 {MAX_PENDING} 张，先处理掉一些',
          values: { MAX_PENDING },
        },
      )
    const id = `m-${newId().slice(0, 8)}`
    const item: PendingMarginChange = {
      id,
      kind: 'margin',
      change: structuredClone(change),
      note,
      agent,
      submittedAt: wallNow(),
      state: 'pending',
      outcome: '',
    }
    bump({ pending: [...store.state.pending, item].slice(-MAX_PENDING * 2) })
    log.info(
      'execution',
      `Agent 提交了一次待确认的${change.kind === 'leverage' ? `改杠杆（${change.leverage}x）` : '改保证金模式'}（${id}）：${change.instrument}`,
    )
    return {
      ok: true,
      id,
      message: /*i18n*/ { id: 'execution.pending.submittedChange', message: '已提交，等人确认后才会生效' },
    }
  }

  /** 人接受一张待确认的订单：现在才进 Gateway，锁、场所、校验都在这时重新过一遍。 */
  function acceptPending(id: string): GatewayResult {
    sweepPending()
    const item = store.state.pending.find((entry) => entry.id === id)
    if (!item) return reject('unknown', /*i18n*/ { id: 'execution.pending.notFound', message: '没有这张待确认的订单' })
    if (item.state === 'expired')
      return reject(
        'unknown',
        /*i18n*/ { id: 'execution.pending.expired', message: '这张待确认的订单已经过期，不能再接受' },
      )
    if (item.state !== 'pending')
      return reject('unknown', /*i18n*/ { id: 'execution.pending.notFound', message: '没有这张待确认的订单' })
    if (item.kind === 'margin') {
      // 锁、账户、仓位和保证金都在接受这一刻重新过一遍
      const gated = lockGate(marginExposure(item.change))
      if (gated) return gated
      const applied = changeMargin(item.change, true)
      resolvePending(
        id,
        applied.ok
          ? { state: 'accepted', outcome: applied.message ? messageText(applied.message) : changedText }
          : { state: 'rejected', outcome: messageText(applied.message) },
      )
      return applied
    }
    const request: OrderRequest = {
      ...item.request,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      comment: `Agent 提交，人工确认${item.note ? `：${item.note}` : ''}`.slice(0, MAX_COMMENT),
    }
    // 下单之前先把这张单记成已接受：订单一落盘就可能被发出去，崩溃时队列里不能还留着一张能再接受一次的单（不会下两张）
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 待确认队列的结果说明存进交易库、经线协议推给界面，是存档文字，不随界面语言变
    resolvePending(id, { state: 'accepted', outcome: '正在下单' })
    const result = place(request, 'accepted', undefined, {
      agent: item.agent,
      reason: item.request.comment ?? '',
    })
    resolvePending(
      id,
      result.ok
        ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          { state: 'accepted', outcome: '已下单' }
        : // 锁着拒的单留在队列里，解锁以后还能接受（同全局锁拦下时的样子）
          result.code === 'locked'
          ? { state: 'pending', outcome: '' }
          : { state: 'rejected', outcome: messageText(result.message) },
    )
    return result
  }

  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  function rejectPending(id: string, reason = '人拒绝了'): GatewayResult {
    sweepPending()
    const item = store.state.pending.find((entry) => entry.id === id)
    if (!item || item.state !== 'pending')
      return reject('unknown', /*i18n*/ { id: 'execution.pending.notFound', message: '没有这张待确认的订单' })
    resolvePending(id, { state: 'rejected', outcome: reason })
    return { ok: true }
  }

  /** 入队后超过时限没人处理的待确认订单标 expired，不能再接受（决策记录 0029 第 6 节）。 */
  function sweepPending() {
    const cutoff = wallNow() - pendingTtl
    if (!store.state.pending.some((item) => item.state === 'pending' && item.submittedAt <= cutoff)) return
    bump({
      pending: store.state.pending.map((item): PendingExecution =>
        item.state === 'pending' && item.submittedAt <= cutoff
          ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            { ...item, state: 'expired', outcome: '超过 1 小时没人处理，已作废' }
          : item,
      ),
    })
  }

  // ---- 保护单（持仓上的止盈止损） ----

  type ProtectionLevel = { qty: string; takeProfit?: string | undefined; stopLoss?: string | undefined }
  type ProtectionInput = {
    takeProfit?: string | null
    stopLoss?: string | null
    /** 止盈、止损触发价看哪种价：不给不动，给了（含 last）就设成它。 */
    takeProfitTrigger?: TriggerPxType | null
    stopLossTrigger?: TriggerPxType | null
    autoStop?: AutoStop | null | undefined
    /**
     * 「原生随单止盈止损」设置开着（setBrackets 才看）：交易所能随单挂、这张入场单没成交也没挂过腿时，撤了它带 attachAlgoOrds 重挂，
     * 不由网关代管（代管有入场单成交到腿发出之间的一次往返没保护）。不给是不换，照旧代管。
     */
    nativeAttach?: boolean
  }
  type PositionProtection = ProtectionInput & {
    readonly watchMode?: ProtectionWatchMode
    levels?: readonly ProtectionLevel[]
    positionQty?: string
    expectedExits?: readonly { id: string; rev: number }[]
  }

  function protectionGroup(order: Order) {
    return (
      order.parentId ??
      (order.exchangeOrderId?.startsWith('bracket:')
        ? order.exchangeOrderId
        : order.exchangeOrderId?.startsWith('oco:')
          ? order.exchangeOrderId.slice(4)
          : order.id)
    )
  }

  /** 输入里给了的触发价类型（按腿）：null 是最新价；没给的腿不在里面。不合法或场所没有的类型拒。 */
  function triggersOf(target: Venue, input: ProtectionInput): Map<ExitLegName, TriggerPxType | null> | GatewayResult {
    const out = new Map<ExitLegName, TriggerPxType | null>()
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      const value = input[`${key}Trigger` as const]
      if (value === undefined) continue
      const type = triggerOf(target, value, key)
      if (type !== null && typeof type === 'object') return type
      out.set(key, type)
    }
    return out
  }

  /** 先验证完整快照与每一档。模拟盘原子替换，交易所逐组等确认。 */
  function replaceLevels(
    account: Account,
    target: Venue,
    spec: InstrumentSpec,
    held: Dec,
    last: string,
    previous: Order[],
    input: PositionProtection,
  ): GatewayResult {
    const { levels, expectedExits } = input
    if (
      !levels ||
      !Array.isArray(levels) ||
      levels.length < 1 ||
      levels.length > 4 ||
      input.takeProfit !== undefined ||
      input.stopLoss !== undefined ||
      input.takeProfitTrigger !== undefined ||
      input.stopLossTrigger !== undefined
    )
      return reject('invalid', /*i18n*/ { id: 'execution.levels.invalid', message: '请单独提交一至四档止盈止损' })
    if (
      !parseDec(input.positionQty)?.eq(held) ||
      !Array.isArray(expectedExits) ||
      expectedExits.length !== previous.length ||
      !previous.every((order) =>
        expectedExits.some((expected) => expected?.id === order.id && expected.rev === order.rev),
      )
    )
      return reject('position', /*i18n*/ { id: 'execution.levels.stale', message: '持仓或保护单已变化，请刷新后重试' })

    const long = held.gt(0)
    const checked: ProtectionLevel[] = []
    let total = dec('0')
    for (const level of levels) {
      const qty = parseDec(level?.qty)
      if (!qty?.gt(0) || !isMultiple(qty, dec(spec.qtyStep)))
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.invalid.badQtyStep', message: 'qty 要是大于 0、符合数量步长的十进制字符串' },
        )
      total = total.plus(qty)
      if (total.gt(held.abs()))
        return reject('position', /*i18n*/ { id: 'execution.levels.tooMuch', message: '保护总量不能超过当前持仓' })
      if (level.takeProfit === undefined && level.stopLoss === undefined)
        return reject('invalid', /*i18n*/ { id: 'execution.levels.empty', message: '每档至少填写止盈或止损' })
      const takeProfit = level.takeProfit === undefined ? undefined : priceOf(level.takeProfit, 'takeProfit', spec)
      if (takeProfit !== undefined && typeof takeProfit !== 'string') return takeProfit
      const stopLoss = level.stopLoss === undefined ? undefined : priceOf(level.stopLoss, 'stopLoss', spec)
      if (stopLoss !== undefined && typeof stopLoss !== 'string') return stopLoss
      const wrong =
        (takeProfit && wrongExitSide('takeProfit', long, takeProfit, last)) ??
        (stopLoss && wrongExitSide('stopLoss', long, stopLoss, last))
      if (wrong) return wrong
      checked.push({ qty: canon(qty), takeProfit, stopLoss })
    }
    // 锁住时逐个旧止损价比较覆盖量。只要任一价位的保护减弱，就不能用换档绕过交易锁。
    if (lockEngaged()) {
      const stops = previous.filter((order) => order.type === 'stop' && order.stopPrice !== null)
      for (const stop of stops) {
        const covers = (price: string) =>
          classifyProtection({ current: dec(stop.stopPrice!), next: dec(price) }, long) !== 'increase'
        // 几张加起来可以比仓位大（触发时按净仓截断），覆盖量最多算到仓位
        const before = D.min(
          held.abs(),
          stops
            .filter((old) => covers(old.stopPrice!))
            .reduce((sum, old) => sum.plus(old.qty).minus(old.filledQty), dec('0')),
        )
        const after = checked
          .filter((level) => level.stopLoss && covers(level.stopLoss))
          .reduce((sum, level) => sum.plus(level.qty), dec('0'))
        if (after.lt(before)) {
          const locked = lockGate('increase')
          if (locked) return locked
        }
      }
    }
    const now = target.now(account)
    if (now === null) return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
    const groups: ProtectionRow[][] = []
    for (const level of checked) {
      const group: ProtectionRow[] = []
      groups.push(group)
      for (const key of ['takeProfit', 'stopLoss'] as const) {
        const price = level[key]
        if (price === undefined) continue
        const result = rules.submit(
          'level',
          { target, account, spec },
          {
            instrument: spec.ref,
            side: long ? 'sell' : 'buy',
            type: legKind(key),
            qty: level.qty,
            price: key === 'takeProfit' ? price : null,
            stopPrice: key === 'stopLoss' ? price : null,
          },
        )
        if (!result.ok) return result
        group.push({ key, order: result.value })
      }
    }
    if (account.external?.provider === 'okx') {
      const locked = lockEngaged()
      return exits.replace(
        account,
        target,
        spec.ref,
        previous,
        groups.map((group) => () => submitGroup(account, target, group, input)),
        () => held.eq(netQty(account.id, spec.ref)) && target.check(account).ok && lockEngaged() === locked,
      )
    }
    let root: string | undefined
    const steps: PlanStep[] = groups.flatMap((group) =>
      group.map(({ key, order }): PlanStep => ({
        kind: 'add',
        run: () => {
          const made = submitProtection(
            target,
            account,
            now,
            key,
            order,
            key === 'stopLoss' && root && group.length === 2 ? { link: 'oco', parentId: root } : null,
            undefined,
            input.watchMode,
          )
          if (made.ok) root = key === 'takeProfit' ? made.id : undefined
          return made
        },
      })),
    )
    const result = runPlan(target, [...steps, ...previous.map((order) => cancelStep(order))])
    if (!result.ok) return result
    bump()
    return { ok: true }
  }

  type ProtectionRow = { key: ExitLegName; order: Checked<OrderFields, 'submit'> }
  function submitGroup(
    account: Account,
    target: Venue,
    group: ProtectionRow[],
    input: PositionProtection,
    /** 止损腿上的自动规则。 */
    rule: Partial<ExitMark> = {},
  ) {
    const result = exits.submitGroup(
      account,
      target,
      group.map(({ key, order }) => {
        const trigger = input[`${key}Trigger`] ?? (input.watchMode === 'mark' ? 'mark' : undefined)
        return {
          ...order,
          reduceOnly: true,
          ...(trigger ? { triggerPxType: trigger } : {}),
          exit: {
            ...(key === 'stopLoss' ? rule : {}),
            leg: key,
            protection: true,
            ...(input.watchMode ? { watchMode: input.watchMode } : {}),
          },
          comment: legComment(PROTECTION_TAG, key),
        }
      }),
    )
    if (result.ok && result.pending) for (const id of result.ids ?? []) submitting.add(id)
    return result
  }

  function submitProtection(
    target: Venue,
    account: Account,
    now: number,
    key: ExitLegName,
    order: Checked<OrderFields, 'submit'>,
    group: { link: 'oco' | 'bracket'; parentId: string } | null,
    trigger?: TriggerPxType | null,
    watchMode?: ProtectionWatchMode,
    rule: Partial<ExitMark> = {},
  ): GatewayResult {
    const accountId = account.id
    const effectiveTrigger =
      trigger ?? (watchMode === 'mark' && target.triggerPxTypes?.includes('mark') ? ('mark' as const) : undefined)
    const added = write({
      type: 'order.add',
      account: accountId,
      orders: [
        {
          ...order,
          tif: 'GTC',
          ...(effectiveTrigger ? { triggerPxType: effectiveTrigger } : {}),
          // 重启后靠它认出是保护单接着看，不记就只能撤掉，仓位没了止损
          reduceOnly: true,
          exit: {
            ...(key === 'stopLoss' ? rule : {}),
            leg: key,
            protection: group?.link !== 'bracket',
            ...(watchMode ? { watchMode } : {}),
          },
          state: 'working',
          createdAt: now,
          ...(group?.link === 'bracket'
            ? { parentId: group.parentId, exchangeOrderId: legGroup('venue', group.parentId) }
            : group
              ? { exchangeOrderId: `oco:${group.parentId}` }
              : {}),
          comment: legComment(group?.link === 'bracket' ? BRACKET_TAG : PROTECTION_TAG, key),
        },
      ],
    })
    if (!added.ok || !added.ids)
      return reject(
        'ledger',
        added.ok ? /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' } : added.message,
      )
    const id = at(added.ids, 0)
    deps.inflight?.before([{ id, accountId, venue: target.id }])
    const sent = target.submit(
      {
        id,
        accountId,
        ...order,
        ...(effectiveTrigger ? { triggerPxType: effectiveTrigger } : {}),
        parentId: group?.parentId ?? null,
        link: group?.link ?? null,
        // 保护单只平仓：不带只减仓的话，仓位平掉后留着的触发单会反向开新仓（k-atana#3851）
        reduceOnly: true,
      },
      account,
    )
    if (sent.ok && sent.pending) submitting.add(id)
    else deps.inflight?.after([id])
    if (!sent.ok) {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
      const comment = `场所拒绝：${messageText(sent.message)}`
      write({
        type: 'order.update',
        updates: [{ id, patch: { state: 'rejected', endedAt: now, comment } }],
      })
      return reject(sent.code, sent.message)
    }
    return { ok: true, id, ...(sent.pending ? { pending: true as const } : {}) }
  }

  type PlanStep = {
    kind: 'release' | 'add' | 'amend' | 'cancel' | 'close' | 'reverse'
    id?: string
    run: (save: (update: VenueUpdate) => void) => GatewayResult
  }

  function cancelStep(order: Order, why?: string): PlanStep {
    return { kind: 'cancel', id: order.id, run: (save) => cancelOrder(order, why, save) }
  }

  function amendStep(target: Venue, id: string, change: Parameters<Venue['amend']>[1]): PlanStep {
    return {
      kind: 'amend',
      id,
      run: (save) => {
        const result = sendAmend(target, id, change)
        if (result.ok && result.update) save(result.update)
        return result
      },
    }
  }

  function runPlan(target: Venue, steps: PlanStep[], persistUpdate = persist, apart = false): GatewayResult {
    if (!steps.length) return { ok: true }
    if (steps.length === 1) return steps[0]!.run(persistUpdate)
    const finish = target.beginPlan?.()
    const changes: VenueOrderChange[] = []
    const save = finish ? (update: VenueUpdate) => changes.push(...update.orders) : persistUpdate
    const pending: string[] = []
    // 几张新挂、改价互不依赖：止盈、止损一起改时不等第一张的回报。
    // 两条腿在交易所是各自一张单（apart）时，撤一条也不耽误另一条；同一张单撤一条腿就是撤整张，要等
    const independent = apart || steps.every((step) => step.kind === 'add' || step.kind === 'amend')
    const done: { kind: PlanStep['kind']; id: string }[] = []
    let result: GatewayResult = { ok: true }
    try {
      for (const step of steps) {
        result = step.run(save)
        if (!result.ok) break
        const id = step.id ?? result.id
        if (result.pending && id) {
          pending.push(id)
          if (
            independent ||
            step.kind === 'release' ||
            (step.kind === 'close' && steps.at(-1)?.kind === 'reverse') ||
            step === steps.at(-1)
          )
            continue
          finish?.(false)
          return partialPlan(
            target,
            done,
            pending,
            reject('venue', /*i18n*/ { id: 'execution.plan.awaiting', message: '上一步的场所回报待核实，未继续执行' }),
          )
        }
        if (id) done.push({ kind: step.kind, id })
      }
    } catch (error) {
      finish?.(false)
      throw error
    }
    finish?.(result.ok)
    if (result.ok) {
      if (changes.length) persistUpdate({ orders: changes, fills: [] })
      return result
    }
    if (!finish) {
      // 现货解冻的撤单要等回报，原单由 venue-exits 按确认结果处理。
      if (steps[0]?.kind === 'release') return result
      return partialPlan(target, done, pending, result)
    }
    const updates = done
      .reverse()
      .flatMap(({ kind, id }) =>
        kind === 'add' || kind === 'close' || kind === 'reverse'
          ? [{ id, patch: { state: 'rejected' as const, endedAt: wallNow(), comment: messageText(result.message) } }]
          : [],
      )
    if (updates.length) {
      const rolled = write({ type: 'order.update', updates })
      if (!rolled.ok)
        return partialPlan(
          target,
          [],
          updates.map((x) => x.id),
          reject('ledger', rolled.message),
        )
    }
    return result
  }

  function partialPlan(
    target: Venue,
    done: { kind: PlanStep['kind']; id: string }[],
    unknown: string[],
    failure: Extract<GatewayResult, { ok: false }>,
  ): GatewayResult {
    const unrestored: string[] = []
    const live: string[] = []
    for (const { kind, id } of done.reverse()) {
      const order = orderOf(id)
      if (kind === 'add' && !unknown.length && order && isLiveOrder(order) && dec(order.filledQty).isZero()) {
        const canceled = target.cancel(id, messageText(failure.message))
        if (canceled?.ok && canceled.update) persist(canceled.update)
        if (!canceled || (canceled.ok && canceled.pending)) {
          unknown.push(id)
          continue
        }
        if (canceled.ok && orderOf(id)?.state === 'canceled') continue
      }
      if (kind !== 'add') unrestored.push(id)
      if (kind !== 'cancel' && order && isLiveOrder(order)) live.push(id)
    }
    if (!live.length && !unknown.length && !unrestored.length) return failure
    const describe = (ids: string[]) =>
      ids
        .map((id) => {
          const o = orderOf(id)
          return o?.exit ? id + ' ' + EXIT_LEG_TEXT[o.exit.leg] : id
        })
        .join(', ') || '—'
    const message = /*i18n*/ {
      id: 'execution.plan.partial',
      message: '部分完成：{why}。仍在场：{live}。待核实：{unknown}。未恢复（含缺失保护或场所不支持还原）：{missing}',
      values: { why: failure.message, live: describe(live), unknown: describe(unknown), missing: describe(unrestored) },
    }
    log.error('execution', messageText(message))
    return { ...failure, message, ids: [...live, ...unknown], partial: { live, unknown, unrestored } }
  }
  /**
   * 给持仓设止盈、止损（照 TradingView 在图上把持仓线上的止盈止损拖出来）：量是现在的持仓量，方向与持仓相反；
   * 止盈是限价单，止损是止损单；两张二选一（一张成交完另一张撤）。字符串是设置（已有的改价，没有的新建），null 是撤掉这一边，不给是不动。
   * 持仓平了、反向了，保护单自己撤（sweepProtection）。持仓后来变大，已有的保护单不跟着变大（待核对：TradingView 怎么处理）。
   */
  const protectionBusy = exits.replacing
  const replaceExits = exits.replace
  function setProtection(accountId: string, instrument: string, input: PositionProtection, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const halted = stoppedFor(accountId)
    if (halted) return halted
    if (protectionBusy(accountId, instrument))
      return reject('venue', /*i18n*/ { id: 'execution.levels.busy', message: '正在换档，请等场所确认' })
    const account = accountOf(accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    const target = venueFor(account)
    const cryptoPaper = account.source === 'paper' && account.paper?.market === 'crypto'
    if (
      input.levels !== undefined &&
      !(account.external?.provider === 'okx' && storedSpec(instrument)?.kind === 'linear') &&
      (!cryptoPaper || target !== paperVenue || deps.paper?.rules.market(instrument) !== 'crypto')
    )
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.levels.paperOnly', message: '分档保护仅用于本机加密货币模拟盘和 OKX 永续净持仓' },
      )
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    // 下面只读净持仓那一腿：双向持仓账户会读成没有仓位，照实说
    if (account.positionMode === 'hedge')
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.protection.hedge',
          message: '这个账户是双向持仓，已有持仓的止盈止损暂时设不了；可以随开仓单一起带',
        },
      )
    const spec = specOn(account, instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ { id: 'execution.unknown.instrument', message: '不认得品种 {instrument}', values: { instrument } },
      )
    if (input.watchMode !== undefined && !PROTECTION_WATCH_MODES.includes(input.watchMode))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badWatchMode', message: 'watchMode 是 last、mark 或 bid_ask' },
      )
    if (input.levels !== undefined && input.autoStop !== undefined)
      return reject('invalid', /*i18n*/ { id: 'execution.levels.auto', message: '分档不能同时设置自动止损' })
    const triggers = triggersOf(target, input)
    if (!(triggers instanceof Map)) return triggers
    const held = dec(netQty(accountId, instrument))
    if (held.isZero())
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.protection.noPosition',
          message: '{instrument} 没有仓位，没有可保护的',
          values: { instrument },
        },
      )
    const long = held.gt(0)
    const side: Side = long ? 'sell' : 'buy'
    const last = target.lastPrice(account, instrument)
    const working = ordersOf(accountId).filter((order) => isLiveOrder(order) && order.instrument === instrument)
    const exits = working.filter((order) => protectsPosition(account, order))
    const coversPosition = (order: Order) => order.side === side && dec(order.qty).minus(order.filledQty).eq(held.abs())
    // OKX、模拟盘、回放认得出随单保护（exits 里就有）；别的直连交易所里网关代管、已经发出去的随单保护就是一张普通委托，
    // 同样改原来那张：另挂一张的话，旧价还在场上生效。held: 的还没发出去，bracket: 的由场所自己管，都不算。
    const knowsLegs = account.source === 'paper' || account.source === 'replay' || account.external?.provider === 'okx'
    const sentLegs = knowsLegs
      ? []
      : working.filter((order) => isBracketLeg(order) && !/^(held|bracket):/.test(order.exchangeOrderId ?? ''))
    // 部分成交的入场单还有活附件时，另挂一组保护会重复占用仓位。已结束但仅覆盖部分仓位的附件可逐单改或整体换档。
    if (cryptoPaper || account.external?.provider === 'okx' || !knowsLegs) {
      const partial = new Set(working.filter((order) => order.state === 'partial').map((order) => order.id))
      const pending = working.some((order) => order.parentId && partial.has(order.parentId) && isBracketLeg(order))
      const needsLevels =
        new Set(exits.map(protectionGroup)).size > 1 ||
        exits.some((order) => !isProtection(order) && !coversPosition(order)) ||
        // 盖不住整个仓位的随单保护（加过仓）：另挂一张的话旧价照样生效；
        // 跟给仓位设的同类保护并存的也一样：下面只会动到其中一张，另一张照旧挂着却回「成功」
        sentLegs.some((order) => !coversPosition(order) || exits.some((other) => other.type === order.type))
      if (pending || (input.levels === undefined && needsLevels))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.multiplePaperExits',
            message: '同一仓位有多张同类保护单，请在图上逐单修改',
          },
        )
    }
    if (input.levels !== undefined) {
      if (last === null)
        return reject(
          'invalid',
          /*i18n*/ { id: 'execution.levels.noLast', message: '缺少最新价，无法判断分档保护方向' },
        )
      return replaceLevels(account, target, spec, held, last, exits, input)
    }
    const legs = [
      {
        key: 'takeProfit' as const,
        type: 'limit' as const,
      },
      {
        key: 'stopLoss' as const,
        type: 'stop' as const,
      },
    ]
    const live = exits.filter(isProtection)
    // 只原地修改覆盖全仓的随单保护。部分仓位各自的保护单仍按单号独立管理。
    const attached = (knowsLegs ? exits.filter((order) => !isProtection(order)) : sentLegs).filter(coversPosition)
    const existing = (type: OrderType) =>
      live.find((order) => order.type === type) ?? attached.find((order) => order.type === type)
    const oldStop = existing('stop')
    const autoError = autoAllowed(
      target,
      input.autoStop === undefined && input.stopLossTrigger === 'index' ? oldStop?.exit?.auto : input.autoStop,
      input.stopLoss === undefined ? oldStop?.stopPrice : input.stopLoss,
      input.stopLossTrigger === undefined ? oldStop?.triggerPxType : input.stopLossTrigger,
      account,
    )
    if (autoError) return autoError
    if (oldStop && input.autoStop !== undefined && input.stopLoss === undefined)
      input = { ...input, stopLoss: oldStop.stopPrice }
    const average = heldRow(accountId, instrument)?.avgPrice
    if (input.autoStop?.trailing && (last === null || !average))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.auto.noLast', message: '缺少最新价或开仓均价，移动止损不知道从哪算起' },
      )
    const originAt = (stop: string | null | undefined) =>
      input.autoStop?.trailing && last && average && stop
        ? trailOrigin(input.autoStop.trailing, { cost: average, last, tick: spec.tickSize, stop, long })
        : undefined
    const autoMark = (stop: string | null | undefined): Partial<ExitMark> => {
      const trailFrom = originAt(stop)
      return { ...(input.autoStop ? { auto: input.autoStop } : {}), ...(trailFrom ? { trailFrom } : {}) }
    }
    // 先校验全部，再动手。
    const checked = new Map<string, string>()
    for (const leg of legs) {
      const value = input[leg.key]
      if (value === undefined) continue
      if (
        !live.some((order) => order.type === leg.type) &&
        attached.filter((order) => order.type === leg.type).length > 1
      )
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.multiplePaperExits',
            message: '同一仓位有多张同类保护单，请在图上逐单修改',
          },
        )
      if (value === null) continue
      const price = priceOf(value, leg.key, spec)
      if (typeof price !== 'string') return price
      const invalid = wrongExitSide(leg.key, long, price, last)
      if (invalid) return invalid
      checked.set(leg.key, price)
    }
    if (
      checked.size === 0 &&
      legs.every((leg) => input[leg.key] !== null || !existing(leg.type)) &&
      !legs.some((leg) => triggers.has(leg.key) && existing(leg.type))
    )
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noProtection', message: '没有要设置的止盈止损' })
    if (lockEngaged()) {
      // 新设或收紧止损是减少；移除、放松止损是增加；止盈不影响敞口（classify.ts）
      const oldStop = existing('stop')
      const newStop = checked.get('stopLoss')
      const gated = lockGate(
        classifyProtection(
          {
            current: oldStop?.stopPrice ? dec(oldStop.stopPrice) : null,
            next: input.stopLoss === undefined ? undefined : input.stopLoss === null ? null : dec(newStop!),
          },
          long,
        ),
      )
      if (gated) return gated
    }
    const plan: PlanStep[] = []
    const remove: PlanStep[] = []
    let root = live[0] ? protectionGroup(live[0]) : undefined
    const profit = existing('limit')
    const shared =
      account.external?.provider === 'okx' &&
      profit &&
      oldStop &&
      profit.exchangeOrderId?.startsWith('bracket:') &&
      profit.exchangeOrderId === oldStop.exchangeOrderId
    if (shared && input.takeProfit === null && input.stopLoss === null) return cancelOrder(profit)
    // 现货的币被这张单冻结着，不能像永续那样先挂新的再撤旧的；撤一条腿又会撤掉整张，另一边跟着没了
    if (shared && spec.kind !== 'linear' && (input.takeProfit === null || input.stopLoss === null))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.spotPairOneSide',
          message: 'OKX 现货的止盈和止损是同一张单，不能只去掉一边；请两边一起去掉，再重新设要留的那一边',
        },
      )
    // OKX 的一张算法单不能事后加一边或去一边：按改完的样子重挂一张，挂上了再撤旧的
    if (account.external?.provider === 'okx' && spec.kind === 'linear' && (profit || oldStop)) {
      const want = {
        takeProfit: input.takeProfit === null ? null : (checked.get('takeProfit') ?? profit?.price ?? null),
        stopLoss: input.stopLoss === null ? null : (checked.get('stopLoss') ?? oldStop?.stopPrice ?? null),
      }
      const reshaped = !!want.takeProfit !== !!profit || !!want.stopLoss !== !!oldStop
      if (reshaped && (want.takeProfit || want.stopLoss)) {
        const rows: ProtectionRow[] = []
        // 原来只护一部分仓位的，重挂还护那么多，不放大到全仓
        const covered = profit ?? oldStop!
        const qty = D.min(dec(covered.qty).minus(covered.filledQty), held.abs())
        for (const { key, type } of legs) {
          const price = want[key]
          if (!price) continue
          const result = rules.submit(
            'level',
            { account, target, spec },
            {
              instrument,
              side,
              type,
              qty: canon(qty),
              price: type === 'limit' ? price : null,
              stopPrice: type === 'stop' ? price : null,
            },
          )
          if (!result.ok) return result
          rows.push({ key, order: result.value })
        }
        const next: PositionProtection = {
          ...input,
          takeProfitTrigger: triggers.has('takeProfit') ? triggers.get('takeProfit') : profit?.triggerPxType,
          stopLossTrigger: triggers.has('stopLoss') ? triggers.get('stopLoss') : oldStop?.triggerPxType,
        }
        // 没动自动规则：起点、保本用没用过、是不是在观察，都带到新单上。
        // 顺手改了止损价也算手动改过，进观察模式，不然下一笔价就把它推回去。
        const movedByHand =
          !!oldStop?.exit?.auto && !!want.stopLoss && !!oldStop.stopPrice && !dec(want.stopLoss).eq(oldStop.stopPrice)
        const kept =
          input.autoStop === undefined && oldStop?.exit
            ? { ...oldStop.exit, ...(movedByHand ? { watching: true } : {}) }
            : autoMark(want.stopLoss)
        const locked = lockEngaged()
        return replaceExits(
          account,
          target,
          instrument,
          [profit, oldStop].filter((order) => order !== undefined),
          [() => submitGroup(account, target, rows, next, kept)],
          () => held.eq(netQty(accountId, instrument)) && target.check(account).ok && lockEngaged() === locked,
        )
      }
    }
    // OKX 永续只设一边也走止盈止损单；现货只设一边照旧走计划单
    const pair =
      account.external?.provider === 'okx' &&
      !exits.length &&
      (checked.size === 2 || (checked.size === 1 && spec.kind === 'linear'))
    let pairedProfit: { id: string; price: string; triggerPxType: TriggerPxType } | undefined
    const group: ProtectionRow[] = []
    let hasSibling = !!root || sentLegs.length > 0
    for (const leg of legs) {
      const value = input[leg.key]
      const old = existing(leg.type)
      if (value === null) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        if (old) remove.push(cancelStep(old, EXIT_LEG_TEXT[leg.key] + '已撤销'))
        continue
      }
      const price = checked.get(leg.key)
      const trigger = triggers.get(leg.key)
      if (price === undefined && !(old && trigger !== undefined)) continue
      if (old) {
        const patch = {
          ...autoPatch(old, input.autoStop, originAt(price ?? old.stopPrice)),
          ...(price === undefined || price === (leg.type === 'limit' ? old.price : old.stopPrice)
            ? {}
            : leg.type === 'limit'
              ? { price }
              : { stopPrice: price }),
          ...(trigger === undefined || (trigger ?? 'last') === (old.triggerPxType ?? 'last')
            ? {}
            : { triggerPxType: trigger ?? ('last' as const) }),
        }
        if (Object.keys(patch).length === 0) continue
        if (!pairedProfit && patch.exit && Object.keys(patch).length === 1) {
          plan.push({ kind: 'amend', id: old.id, run: () => saveAuto(old, input.autoStop!, originAt(old.stopPrice)) })
          continue
        }
        const change = rules.amend('protection', { target, account, spec }, old, {
          ...patch,
          ...(pairedProfit ? { pairedProfit } : {}),
        })
        if (!change.ok) return change
        if (
          shared &&
          old === profit &&
          (input.autoStop !== undefined ||
            (checked.has('stopLoss') && checked.get('stopLoss') !== oldStop.stopPrice) ||
            (triggers.has('stopLoss') && (triggers.get('stopLoss') ?? 'last') !== (oldStop.triggerPxType ?? 'last')))
        ) {
          pairedProfit = {
            id: old.id,
            price: price ?? old.price!,
            triggerPxType: trigger === undefined ? (old.triggerPxType ?? 'last') : (trigger ?? 'last'),
          }
          continue
        }
        plan.push(amendStep(target, old.id, change.value))
        continue
      }
      if (price === undefined) continue
      const now = target.now(account)
      if (now === null) return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
      const peer = cryptoPaper && live.find((order) => input[legKeyOf(order)] !== null)
      const qty = peer ? dec(peer.qty).minus(peer.filledQty) : held.abs()
      const result = rules.submit(
        'protection',
        { account, target, spec },
        {
          instrument,
          side,
          type: leg.type,
          qty: canon(qty),
          price: leg.type === 'limit' ? price : null,
          stopPrice: leg.type === 'stop' ? price : null,
        },
      )
      if (!result.ok) return result
      if (pair) {
        group.push({ key: leg.key, order: result.value })
        continue
      }
      const unlinked = hasSibling ? (target.unsupportedOcoLink ?? target.noLinkedExits?.(instrument)) : null
      if (unlinked) return reject('invalid', unlinked)
      hasSibling = true
      // 预检时还没有第一腿的单号，执行时再把第二腿接到同一组。
      const entryId = cryptoPaper ? attached[0]?.parentId : null
      plan.push({
        kind: 'add',
        run: () => {
          const made = submitProtection(
            target,
            account,
            now,
            leg.key,
            result.value,
            entryId ? { link: 'bracket', parentId: entryId } : root ? { link: 'oco', parentId: root } : null,
            trigger,
            input.watchMode,
            autoMark(price),
          )
          if (made.ok) root ??= made.id
          return made
        },
      })
    }
    if (pair) return submitGroup(account, target, group, input, autoMark(checked.get('stopLoss')))
    const applied = runPlan(target, [...plan, ...remove], persist, !knowsLegs)
    if (!applied.ok) return applied
    bump()
    return applied
  }

  // ---- 括号单（挂着的入场单上的止盈止损） ----

  /**
   * 给一张挂着的入场单挂、改、撤止盈止损（照 TradingView 从委托药丸上拖出 TP / SL）：字符串是设置（已有的改价，没有的新建），null 撤那一边，不给不动。
   * 腿的量跟入场单已成交的量走（没成交时睡着），二选一；入场单一手没成交就撤了，腿跟着撤。下单面板带止盈止损下的新单走同一套腿（submitAll）。
   * 场所怎么接见 legModeOf：回放、模拟盘自己认 link；OKX 下单时带了腿的改交易所侧那一对，没带过的网关代管；QMT 不能挂。
   */
  function setBrackets(orderId: string, given: ProtectionInput, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const entry = orderOf(orderId)
    const halted = stoppedFor(entry?.accountId)
    if (halted) return halted
    if (!entry) return reject('unknown', /*i18n*/ { id: 'execution.unknown.order', message: '没有这张订单' })
    if (!canRebuild(entry)) return badSlice()
    if (!isLiveOrder(entry))
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.orderEnded', message: '这张订单已经{state}', values: { state: entry.state } },
      )
    if (exitLegOf(entry) !== null || isBracketLeg(entry))
      return reject('invalid', /*i18n*/ { id: 'execution.brackets.onExit', message: '止盈止损单上不能再挂止盈止损' })
    const account = accountOf(entry.accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    const target = venueFor(account)
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    const currentStop = legsOfEntry(entry).find((item) => isLiveOrder(item) && legKeyOf(item) === 'stopLoss')
    const autoError = autoAllowed(
      target,
      given.autoStop === undefined && given.stopLossTrigger === 'index' ? currentStop?.exit?.auto : given.autoStop,
      given.stopLoss === undefined ? currentStop?.stopPrice : given.stopLoss,
      given.stopLossTrigger === undefined ? currentStop?.triggerPxType : given.stopLossTrigger,
      account,
    )
    if (autoError) return autoError
    const triggers = triggersOf(target, given)
    if (!(triggers instanceof Map)) return triggers
    // 只改触发价类型、没给价：价取现有那条腿的
    const input: ProtectionInput = { ...given }
    if (given.autoStop !== undefined && currentStop && input.stopLoss === undefined)
      input.stopLoss = currentStop.stopPrice
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      if (input[key] !== undefined || !triggers.has(key)) continue
      const leg = legsOfEntry(entry).find((item) => isLiveOrder(item) && legKeyOf(item) === key)
      if (leg) input[key] = key === 'takeProfit' ? leg.price : leg.stopPrice
    }
    const unlinked = target.noLinkedExits?.(entry.instrument)
    if (unlinked) return reject('venue', unlinked)
    const mode = legModeOf(target, entry)
    if (mode === null)
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.brackets.unsupported', message: '这个账户的场所不能给挂单挂止盈止损' },
      )
    const replaceable = mode === 'held' && canReplaceWithAttached(entry, target, input)
    const heldTriggerLast = () =>
      mode === 'held' && triggers.get('takeProfit')
        ? reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.brackets.heldTriggerLast',
              message:
                '网关代管的止盈是只减仓限价单，只能按最新价；要按标记价、指数价触发，得随单挂（打开「原生随单止盈止损」，且这张单没成交）',
            },
          )
        : null
    if (!replaceable) {
      const blocked = heldTriggerLast()
      if (blocked) return blocked
    }
    const spec = storedSpec(entry.instrument)
    if (!spec) return reject('unknown', /*i18n*/ { id: 'execution.unknown.instrumentShort', message: '不认得品种' })
    const buy = entry.side === 'buy'
    const reference = entry.price ?? entry.stopPrice
    const checked = new Map<ExitLegName, string>()
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      const value = input[key]
      if (value === undefined || value === null) continue
      const price = priceOf(value, key, spec)
      if (typeof price !== 'string') return price
      if (reference !== null) {
        // 买单的止盈在入场价上方、止损在下方；卖单反过来（同下单时带止盈止损的校验）
        const above = dec(price).gt(dec(reference))
        const wantAbove = key === 'takeProfit' ? buy : !buy
        if (above !== wantAbove || dec(price).eq(dec(reference)))
          return reject(
            'invalid',
            key === 'takeProfit'
              ? /*i18n*/ {
                  id: 'execution.invalid.takeProfitSide',
                  message: '止盈价要{direction}入场价 {reference}',
                  values: { direction: wantAbove ? DIR_ABOVE : DIR_BELOW, reference },
                }
              : /*i18n*/ {
                  id: 'execution.invalid.stopLossSide',
                  message: '止损价要{direction}入场价 {reference}',
                  values: { direction: wantAbove ? DIR_ABOVE : DIR_BELOW, reference },
                },
          )
      }
      checked.set(key, price)
    }
    const live = legsOfEntry(entry).filter(isLiveOrder)
    const existing = (key: ExitLegName) => live.find((leg) => legKeyOf(leg) === key)
    if (
      checked.size === 0 &&
      (['takeProfit', 'stopLoss'] as const).every((key) => input[key] !== null || !existing(key))
    )
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noProtection', message: '没有要设置的止盈止损' })
    const opensLegs = !buy && spec.allowShort === false
    if (lockEngaged()) {
      // 现货卖单带的买入止盈/止损触发会把卖掉的再买回来，不是保护：新增/改挂属于加仓，撤掉它才不算增加
      if (opensLegs) {
        if (checked.size > 0) {
          const gated = lockGate('increase')
          if (gated) return gated
        }
      } else {
        // 同持仓的保护单：新设或收紧止损是减少，撤掉、放松止损是增加，止盈不影响敞口
        const oldStop = existing('stopLoss')
        // 现货卖单带的买入止损触发会把卖掉的再买回来，不是保护：撤掉、放松它都不算增加
        const guards = oldStop?.stopPrice && !opensOnly(oldStop) ? dec(oldStop.stopPrice) : null
        const gated = lockGate(
          classifyProtection(
            {
              current: guards,
              next:
                input.stopLoss === undefined
                  ? undefined
                  : input.stopLoss === null
                    ? null
                    : dec(checked.get('stopLoss')!),
            },
            buy,
          ),
        )
        if (gated) return gated
      }
    }
    // 只在账户有风控锁时拦：腿是随卖单带的，不当独立新买单去算限额，跟带着腿下单一个口径
    if (opensLegs && checked.size > 0 && guard.sync(account).lock) {
      const blocked = guard.check(account, {
        instrument: spec.ref,
        side: 'buy',
        qty: dec(entry.qty),
        price: checked.get('stopLoss') ?? checked.get('takeProfit') ?? reference ?? target.lastPrice(account, spec.ref),
        spec,
        reducing: false,
        withExits: false,
      })
      if (blocked) return blocked
    }
    const now = target.now(account)
    if (now === null) return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })

    const added = new Map<ExitLegName, string>()
    const round = mode === 'held' ? Math.max(1, ...allLegsOf(entry).map(roundOf)) : 1
    const turn = round > 1 ? `#${round}` : ''
    const add = (key: ExitLegName, price: string) => {
      const wrote = write({
        type: 'order.add',
        account: account.id,
        orders: [
          {
            ...legRow(entry, key, price, now, triggers.get(key) ?? null, input.autoStop),
            instrument: entry.instrument,
          },
        ],
      })
      if (!wrote.ok || !wrote.ids)
        return reject(
          'ledger',
          wrote.ok ? /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' } : wrote.message,
        )
      const id = at(wrote.ids, 0)
      write({
        type: 'order.update',
        updates: [{ id, patch: { exchangeOrderId: `${legGroup(mode, entry.id)}${turn}`, parentId: entry.id } }],
      })
      added.set(key, id)
      return id
    }
    const failAdded = (message: Message, ids: readonly string[] = [...added.values()]) => {
      if (ids.length > 0)
        write({
          type: 'order.update',
          updates: ids.map((id) => ({
            id,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
            patch: { state: 'rejected' as const, endedAt: now, comment: `场所拒绝：${messageText(message)}` },
          })),
        })
    }

    const context = { account, target, spec }
    if (mode === 'native') {
      if (amending.has(entry.id)) return amendPending()
      if (!target.amendBracket)
        return reject(
          'venue',
          /*i18n*/ { id: 'execution.brackets.unsupported', message: '这个账户的场所不能给挂单挂止盈止损' },
        )
      const tp = checked.get('takeProfit')
      const sl = checked.get('stopLoss')
      if (
        currentStop &&
        input.autoStop !== undefined &&
        sl === currentStop.stopPrice &&
        input.takeProfit !== null &&
        (tp === undefined || tp === existing('takeProfit')?.price) &&
        ![...triggers].some(([key, type]) => (type ?? 'last') !== (existing(key)?.triggerPxType ?? 'last'))
      )
        return saveAuto(currentStop, input.autoStop)
      const change = rules.bracket('protection', context, entry, {
        ...(tp !== undefined
          ? { takeProfit: { price: tp } }
          : input.takeProfit === null && existing('takeProfit')
            ? { takeProfit: null }
            : {}),
        ...(sl !== undefined
          ? { stopLoss: { stopPrice: sl } }
          : input.stopLoss === null && existing('stopLoss')
            ? { stopLoss: null }
            : {}),
      })
      if (!change.ok) return change
      for (const [key, price] of checked) {
        if (existing(key)) continue
        const id = add(key, price)
        if (typeof id !== 'string') {
          if (!id.ok) failAdded(id.message)
          return id
        }
      }
      // 给了类型就带上；没给的现有腿带台账里记着的（OKX 改价时类型要一并带）
      const legs = change.bind((key) => {
        const id = added.get(key) ?? existing(key)!.id
        const type = triggers.has(key) ? triggers.get(key) : orderOf(id)?.triggerPxType
        return {
          id,
          ...(type ? { triggerPxType: type } : {}),
          ...(added.has(key) ? { fresh: true } : autoPatch(existing(key)!, input.autoStop)),
        }
      })
      const sent = target.amendBracket(entry.id, legs)
      if (!sent.ok) {
        failAdded(sent.message)
        return reject(sent.code, sent.message)
      }
      if (sent.pending) amending.set(entry.id, 'bracket')
      if (sent.update) persistNow(sent.update)
      bump()
      return { ok: true, id: entry.id, ids: [...added.values()] }
    }

    const plan: PlanStep[] = []
    const remove: PlanStep[] = []
    for (const key of ['takeProfit', 'stopLoss'] as const) {
      const value = input[key]
      const old = existing(key)
      if (value === undefined) continue
      if (value === null) {
        if (!old) continue
        const why = messageText(
          /*i18n*/ { id: 'execution.plan.legCanceled', message: '{leg}已撤销', values: { leg: EXIT_LEG_TEXT[key] } },
        )
        remove.push(
          mode === 'held'
            ? {
                kind: 'cancel',
                id: old.id,
                run: () => {
                  endLeg(old, now, why)
                  return { ok: true }
                },
              }
            : cancelStep(old, why),
        )
        continue
      }
      const price = checked.get(key)!
      const trigger = triggers.get(key)
      const changedTrigger = trigger !== undefined && (trigger ?? 'last') !== (old?.triggerPxType ?? 'last')
      const patch = {
        ...(old ? autoPatch(old, input.autoStop) : {}),
        ...((key === 'takeProfit' ? old?.price : old?.stopPrice) === price
          ? {}
          : key === 'takeProfit'
            ? { price }
            : { stopPrice: price }),
        ...(changedTrigger ? { triggerPxType: trigger ?? ('last' as const) } : {}),
      }
      if (old) {
        if (Object.keys(patch).length === 0) continue
        if (patch.exit && Object.keys(patch).length === 1) {
          plan.push({ kind: 'amend', id: old.id, run: () => saveAuto(old, input.autoStop!) })
          continue
        }
        const change = rules.amend('protection', { account, target, spec }, old, patch)
        if (!change.ok) return change
        if (mode === 'held' && old.exchangeOrderId?.startsWith(HELD_PREFIX)) {
          plan.push({
            kind: 'amend',
            id: old.id,
            run: () => {
              const stop = existing('stopLoss')
              const watching =
                input.autoStop === undefined && stop?.exit?.auto && ('price' in patch || 'stopPrice' in patch)
                  ? { id: stop.id, patch: { exit: { ...stop.exit, watching: true } } }
                  : undefined
              const saved = write({
                type: 'order.update',
                updates:
                  watching && watching.id === old.id
                    ? [{ id: old.id, patch: { ...patch, ...watching.patch } }]
                    : [{ id: old.id, patch }, ...(watching ? [watching] : [])],
              })
              return saved.ok ? { ok: true } : reject('ledger', saved.message)
            },
          })
        } else plan.push(amendStep(target, old.id, change.value))
        continue
      }
      const row = legRow(entry, key, price, now, triggers.get(key) ?? null, input.autoStop)
      const change = rules.submit(
        'protection',
        { account, target, spec },
        {
          instrument: entry.instrument,
          side: row.side,
          type: row.type,
          qty: entry.qty,
          price: row.price,
          stopPrice: row.stopPrice,
        },
      )
      if (!change.ok) return change
      plan.push({
        kind: 'add',
        run: () => {
          const id = add(key, price)
          if (typeof id !== 'string') return id
          if (mode === 'held') return { ok: true, id }
          deps.inflight?.before([{ id, accountId: account.id, venue: target.id }])
          const sent = target.submit(
            {
              id,
              accountId: account.id,
              ...change.value,
              ...('triggerPxType' in row ? { triggerPxType: row.triggerPxType } : {}),
              parentId: entry.id,
              link: 'bracket',
              reduceOnly: true,
              ...legPosSide(account, entry),
            },
            account,
          )
          if (!sent.ok || !sent.pending) deps.inflight?.after([id])
          if (!sent.ok) {
            failAdded(sent.message, [id])
            return reject(sent.code, sent.message)
          }
          return { ...sent, id }
        },
      })
    }
    if (replaceable) {
      const replaced = replaceWithAttached(entry, input)
      if (replaced) return replaced
      const blocked = heldTriggerLast()
      if (blocked) return blocked
    }
    const applied = runPlan(target, [...plan, ...remove], persistNow)
    if (!applied.ok) return applied
    // 代管的腿：入场单已经有成交的，新挂的这就按成交量发出去
    if (mode === 'held') syncHeldLegs(entry.id)
    bump()
    log.info(
      'execution',
      `${entry.id} 的止盈止损：${[...checked].map(([key, price]) => `${EXIT_LEG_TEXT[key]} ${price}`).join('、') || '撤销'}`,
    )
    return { ok: true, id: entry.id, ids: [...added.values()] }
  }

  // ---- 挂单上加止盈止损：撤了重挂，带上随单的 ----

  /** 等着撤单确认再重挂的入场单：撤成了（一手没成交）才重挂，别的情形不动。超时的丢掉，免得用户后来自己撤单时被当成这一次。 */
  const replacing = new Map<string, { at: number; resume: () => void }>()
  const REPLACE_WAIT_MS = 15_000

  function settleReplacements() {
    for (const [id, item] of replacing) {
      const order = orderOf(id)
      if (order && isLiveOrder(order)) {
        if (wallNow() - item.at > REPLACE_WAIT_MS) replacing.delete(id)
        continue
      }
      replacing.delete(id)
      if (order?.state === 'canceled' && dec(order.filledQty).isZero()) item.resume()
      else log.warn('execution', `${id} 撤单时已有成交或没撤成，不重挂`)
    }
  }

  /**
   * 能不能撤了入场单带 attachAlgoOrds 重挂：场所能随单挂、这张是没成交的普通限价单、没挂过腿、不是减仓单、没锁、给的是要设的价。
   * 减仓单（方向与持仓相反）台账里不记 reduceOnly，宁可不换。
   */
  function canReplaceWithAttached(entry: Order, target: Venue, input: ProtectionInput): boolean {
    if (input.nativeAttach !== true || !target.nativeBracket || lockEngaged()) return false
    if (entry.type !== 'limit' || entry.price === null || entry.state !== 'working') return false
    if (!dec(entry.filledQty).isZero() || legsOfEntry(entry).some(isLiveOrder)) return false
    if (input.takeProfit === null || input.stopLoss === null) return false
    if (input.takeProfit === undefined && input.stopLoss === undefined) return false
    const held = dec(netQty(entry.accountId, entry.instrument))
    return held.isZero() || (entry.side === 'buy') === held.gt(0)
  }

  /** 撤入场单，撤成了再下一张一样的、带上腿；重挂被拒就下回原样的单、腿由网关代管。返回 null 是撤单没发出去，调用方照旧代管。 */
  function replaceWithAttached(entry: Order, input: ProtectionInput): GatewayResult | null {
    const request: OrderRequest = {
      account: entry.accountId,
      instrument: entry.instrument,
      side: entry.side,
      type: 'limit',
      qty: entry.qty,
      price: entry.price,
      tif: (entry.tif ?? 'GTC') as Tif,
      comment: entry.comment,
    }
    const legs = {
      ...(typeof input.takeProfit === 'string' ? { takeProfit: input.takeProfit } : {}),
      ...(typeof input.stopLoss === 'string' ? { stopLoss: input.stopLoss } : {}),
      ...(input.takeProfitTrigger ? { takeProfitTrigger: input.takeProfitTrigger } : {}),
      ...(input.stopLossTrigger ? { stopLossTrigger: input.stopLossTrigger } : {}),
    }
    let placedIds: string[] = []
    let failure: GatewayResult | undefined
    replacing.set(entry.id, {
      at: wallNow(),
      resume: () => {
        const attached = place({ ...request, ...legs }, 'ui')
        if (attached.ok) {
          placedIds = attached.ids ?? []
          log.info('execution', `${entry.id} 撤了重挂，带随单止盈止损：${attached.id}`)
          return
        }
        failure = partialPlan(venueFor(accountOf(entry.accountId)!)!, [{ kind: 'cancel', id: entry.id }], [], attached)
      },
    })
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
    const canceled = cancelOrder(entry, '改为随单止盈止损：撤了重挂')
    if (!canceled.ok) {
      replacing.delete(entry.id)
      return null
    }
    bump()
    return failure ?? { ok: true, id: entry.id, ids: placedIds }
  }

  // ---- 回放账户 ----

  /** 现在这一段回放对应的回放账户（没结束的）；没有是 undefined。 */
  function replayAccount(): Account | undefined {
    const ref = venue.bindRef()
    if (ref === null) return undefined
    return (ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
      (account) =>
        account.source === 'replay' &&
        account.archivedAt === null &&
        account.external?.provider === 'replay' &&
        account.external.ref === ref &&
        account.replay?.endedAt === null,
    )
  }

  /** 暂停着的回放交易：没结束，也没绑在现在这一段回放上（退出了回放、刷新了页面）。 */
  function pausedReplayAccounts(): Account[] {
    const ref = venue.bindRef()
    return (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
      (account) =>
        account.source === 'replay' &&
        account.archivedAt === null &&
        account.replay?.endedAt === null &&
        account.external?.ref !== ref,
    )
  }

  const tradeCount = (accountId: string): number =>
    (ledger.queryAll({ kind: 'trades', account: accountId }) as unknown[]).length

  function openReplayAccount(input: ReplayAccountInput): GatewayResult {
    const ref = venue.bindRef()
    if (ref === null)
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.notReplayingOpen', message: '没有在回放：先开始回放，再开回放账户' },
      )
    if (replayAccount())
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.replayHasAccount', message: '这一段回放已经有回放账户了' },
      )
    const slippageTicks = input.slippageTicks ?? DEFAULT_VENUE_CONFIG.slippageTicks
    if (!Number.isInteger(slippageTicks) || slippageTicks < 0 || slippageTicks > 100)
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badSlippage', message: 'slippageTicks 是 0 到 100 的整数' },
      )
    const rate = normalize(input.commissionRate ?? '0')
    const perUnit = normalize(input.commissionPerUnit ?? '0')
    if (rate === null || perUnit === null || parseDec(rate)!.lt(0) || parseDec(perUnit)!.lt(0))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badCommission', message: '佣金要是不小于 0 的十进制字符串' },
      )
    const cash = input.initialCash === undefined ? null : normalize(input.initialCash)
    if (input.initialCash !== undefined && (cash === null || !parseDec(cash)!.gt(0)))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badStartCash', message: '起始资金要是大于 0 的十进制字符串' },
      )
    const spec = ensureSpec(input.instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: input.instrument },
        },
      )
    // 盈亏落在品种的计价币上，没有汇率换算：账户币种只能是计价币（TradingView 可选基础币种并换算：待核对）。
    if (input.currency !== spec.quote)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.currencyMismatch',
          message: '币种要和品种的计价币一致（{quote}）：回放交易没有汇率换算',
          values: { quote: spec.quote },
        },
      )
    const current = deps.replay.current()
    const start = current?.time ?? Date.now()
    const limitTouchFills = input.limitTouchFills ?? DEFAULT_VENUE_CONFIG.limitTouchFills
    // 这一段这个品种有没有逐笔：没有就按 K 线估算，开账户时定下来、记在账户上，整段不变（#394，决策记录 0032）。
    const fidelity = current ? deps.replay.fidelity(current.session, input.instrument) : 'tick'
    const created = write({
      type: 'account.create',
      name: input.name,
      currency: input.currency,
      source: 'replay',
      positionMode: 'netting',
      external: { provider: 'replay', ref },
      replay: {
        instrument: input.instrument,
        start,
        cash,
        commissionRate: rate,
        commissionPerUnit: perUnit,
        slippageTicks,
        limitTouchFills,
        ...(fidelity === 'bar' ? { fidelity } : {}),
        lastTime: start,
        endedAt: null,
      },
    })
    if (!created.ok || !created.id)
      return reject(
        'ledger',
        created.ok ? /*i18n*/ { id: 'execution.ledger.noAccountId', message: '台账没有返回账户号' } : created.message,
      )
    venue.configure(created.id, { slippageTicks, limitTouchFills, fidelity })
    commissions.set(created.id, { rate: dec(rate), perUnit: dec(perUnit) })
    // 没下单也要有最新价（买卖按钮、面板头上显示）：开账户就开始收这个品种的逐笔。
    const fresh = accountOf(created.id)
    if (fresh) venue.watch(fresh, input.instrument)
    if (cash !== null) {
      const deposited = write({
        type: 'cashflow.add',
        account: created.id,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
        cashflows: [{ time: start, kind: 'deposit', currency: input.currency, amount: cash, note: '回放初始资金' }],
      })
      if (!deposited.ok) log.warn('execution', `起始资金没能记进台账：${messageText(deposited.message)}`)
      else recordInitialSnapshot(created.id, start, cash, input.currency)
    }
    bump()
    log.info('execution', `开了回放账户「${input.name}」`)
    return { ok: true, id: created.id }
  }

  /** 台账里还挂着的委托交回场所接着撮合（接着继续回放、模拟盘服务重启，#3044）：括号单的入场单已经结束的也一起交（出场额度看它）。 */
  function restoreEntries(accountId: string): VenueRestoreIn[] {
    const all = ordersOf(accountId)
    const restricted = !!guard.data().locks[accountId]
    const trades = ledger.queryAll({ kind: 'trades', account: accountId }) as Trade[]
    // 用户下的只减仓单记在下单意图里（request.reduceOnly），平仓单和保护单没有意图、记在委托上（order.reduceOnly）：接回时从意图读，场所撮合前照旧按仓位复核（#3047 评审）
    const intents = new Map(
      (ledger.queryAll({ kind: 'intents', account: accountId }) as Intent[]).map((intent) => [intent.id, intent]),
    )
    // 委托上还没有 reduceOnly 字段时下的平仓单、保护单：没有意图，备注只有网关会这样写。按只减仓接回，最多是没仓位可减被撤，开不出反向仓。
    const isOldExit = (order: Order) =>
      !order.intentId && ((order.type === 'market' && order.comment === CLOSE_COMMENT) || exitLegOf(order) !== null)
    const restoreOf = (order: Order): VenueRestoreIn => {
      const fills = trades.filter((trade) => trade.orderId === order.id)
      const link = order.exchangeOrderId?.startsWith('oco:')
        ? 'oco'
        : order.exchangeOrderId?.startsWith('bracket:')
          ? 'bracket'
          : null
      return {
        id: order.id,
        ...(order.slice ? { slice: order.slice } : {}),
        accountId: order.accountId,
        instrument: order.instrument,
        side: order.side,
        type: order.type,
        qty: order.qty,
        price: order.price,
        stopPrice: order.stopPrice,
        ...(order.triggerPxType ? { triggerPxType: order.triggerPxType } : {}),
        parentId:
          link && order.exchangeOrderId ? order.exchangeOrderId.slice(order.exchangeOrderId.indexOf(':') + 1) : null,
        link,
        state: order.state,
        filledQty: order.filledQty,
        cost: fills.reduce((sum, trade) => sum.plus(dec(trade.price).times(trade.qty)), ZERO),
        fills: fills.length,
        ...(order.tif ? { tif: order.tif as Tif } : {}),
        ...(order.tif === 'DAY' ? { createdAt: order.createdAt } : {}),
        ...(order.ocoGroupId ? { ocoGroupId: order.ocoGroupId } : {}),
        ...(order.closeOnTrigger ? { closeOnTrigger: true } : {}),
        // 反手的市价单还没成交：接回以后止盈止损照样先让它
        ...(order.type === 'market' && order.comment === REVERSE_COMMENT ? { flips: true } : {}),
        // 顶层的单（不是括号腿、保护单）：意图找得到就带上只减仓；找不到是 reduceOnlyKnown false，调用方决定接不接
        ...(link === 'bracket'
          ? { reduceOnly: false }
          : restricted || link === 'oco' || order.reduceOnly || isOldExit(order)
            ? { reduceOnly: true }
            : order.intentId && intents.has(order.intentId)
              ? { reduceOnly: intents.get(order.intentId)!.request.reduceOnly }
              : { reduceOnlyKnown: false }),
        // 集合竞价单（#3044）：顺延了几次、从哪一刻起算它等的下一次，都从委托的过程里读
        ...(isAuctionTif(order.tif)
          ? {
              deferrals: (order.events ?? []).filter((event) => event.kind === 'deferred').length,
              auctionSince: (order.events ?? [])
                .filter((event) => event.kind === 'deferred')
                .reduce((since, event) => Math.max(since, event.time), order.createdAt),
            }
          : {}),
        // 回放：退出期间的行情要补着撮合，每张单只吃它挂上去以后的
        ...(accountOf(accountId)?.source === 'replay' ? { activeFrom: order.activeFrom ?? order.createdAt } : {}),
        ...(order.queue !== undefined ? { queue: order.queue } : {}),
        ...(order.crossing === undefined ? {} : { crossing: order.crossing }),
      }
    }
    // 发出去以后没收到场所回话的（待核实）不接回场所：不自动重发
    const live = all.filter((order) => isLiveOrder(order) && !deps.isUnverified?.(order.id))
    const entries = new Map<string, VenueRestoreIn>()
    for (const order of live) {
      const entry = restoreOf(order)
      // 括号单的入场单已经结束时也要交给场所：出场额度要看它成交了多少。
      if (entry.link === 'bracket' && entry.parentId) {
        const parent = all.find((item) => item.id === entry.parentId)
        if (parent) entries.set(parent.id, restoreOf(parent))
      }
      entries.set(order.id, entry)
    }
    // 按台账记的排队先后接回：改过价的排在改价的那一刻，同一刻的看号
    return [...entries.values()].sort(
      (a, b) => (a.activeFrom ?? 0) - (b.activeFrom ?? 0) || (a.queue ?? 0) - (b.queue ?? 0),
    )
  }

  /** 接着上次的回放交易继续：账户绑到现在这一段回放上，挂单接回场所（回放时刻不能比账户记到的最后一刻早）。 */
  function resumeReplayAccount(accountId: string): GatewayResult {
    const halted = stoppedFor(accountId)
    if (halted) return halted
    const account = accountOf(accountId)
    const meta = account?.replay
    if (!account || account.source !== 'replay' || !meta)
      return reject('account', /*i18n*/ { id: 'execution.account.notReplay', message: '这不是回放交易的账户' })
    if (meta.endedAt !== null)
      return reject('ended', /*i18n*/ { id: 'execution.ended.replayTradingEnded', message: '这次回放交易已经结束了' })
    const ref = venue.bindRef()
    const current = deps.replay.current()
    if (ref === null || !current)
      return reject('ended', /*i18n*/ { id: 'execution.ended.notReplaying', message: '没有在回放：先开始回放' })
    const bound = replayAccount()
    if (bound && bound.id !== account.id)
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.replayHasAccount', message: '这一段回放已经有回放账户了' },
      )
    if (current.time < meta.lastTime)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.ended.replayEarlier',
          message: '回放时刻比这个账户记到的最后一刻早（{time}），接不上',
          values: { time: new Date(meta.lastTime).toISOString() },
        },
      )
    if (!ensureSpec(meta.instrument))
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: meta.instrument },
        },
      )
    // 按逐笔撮合的回放交易接到一段没有逐笔的回放上会悄悄换成估算：不接（按 K 线估算的接到哪一段都还是估算）。
    const fidelity = meta.fidelity ?? 'tick'
    if (fidelity === 'tick' && deps.replay.fidelity(current.session, meta.instrument) === 'bar')
      return reject(
        'venue',
        /*i18n*/ {
          id: 'execution.venue.noTicks',
          message: '这次回放交易按逐笔撮合，现在这一段回放没有逐笔，只能按 K 线估算，接不上',
        },
      )
    if (account.external?.ref !== ref) {
      const rebound = write({
        type: 'account.update',
        account: account.id,
        patch: { external: { provider: 'replay', ref } },
      })
      if (!rebound.ok) return reject('ledger', rebound.message)
    }
    venue.configure(account.id, {
      slippageTicks: meta.slippageTicks,
      limitTouchFills: meta.limitTouchFills,
      fidelity,
    })
    commissions.set(account.id, { rate: dec(meta.commissionRate), perUnit: dec(meta.commissionPerUnit) })
    const fresh = accountOf(account.id)!
    const entries = restoreEntries(account.id)
    const restored = (venueFor(fresh) ?? venue).restore(rules.restore('restore', entries), fresh)
    if (!restored.ok) return reject(restored.code, restored.message)
    // 在接回挂单之后：有挂单的那一路要从上次撮合到的那一刻补起
    for (const ref of new Set([meta.instrument, ...heldRefs(account.id)])) venue.watch(fresh, ref)
    bump({ ended: store.state.ended?.accountId === account.id ? null : store.state.ended })
    log.info('execution', `接着继续回放账户「${account.name}」，接回 ${entries.filter(isLiveOrder).length} 张挂单`)
    return { ok: true, id: account.id }
  }

  /**
   * 暂停一次回放交易（它绑的那一段回放结束了：退出、重选起点）：挂单留在台账里不动，记下最后一刻，有过交易就让界面弹出结果。
   * 回放是 session 号标的，这个函数只在「上一段是哪一段」已知时调。
   */
  function pauseSession(session: number) {
    const account = (ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
      (item) =>
        item.source === 'replay' &&
        item.replay?.endedAt === null &&
        item.external?.provider === 'replay' &&
        item.external.ref === `${token}:${session}`,
    )
    if (!account?.replay) return
    advanceProgress(account, venue.lastTime(account))
    if (tradeCount(account.id) > 0 || ordersOf(account.id).length > 0)
      bump({ ended: { accountId: account.id, resumable: true } })
    else bump()
  }
  let seenSession: number | null = deps.replay.current()?.session ?? null
  const stopWatchingReplay = deps.replay.subscribe(() => {
    const now = deps.replay.current()?.session ?? null
    const before = seenSession
    seenSession = now
    if (before !== null && before !== now) pauseSession(before)
    else bump()
    if (now !== null && now !== before) rejoinSession()
  })

  /**
   * 同一段回放又回来了（页面从前进后退缓存里恢复：离开时服务收到「没在回放」，场所把行情和挂单都撤了）：账户还绑着这一段，照「继续」接回来。
   * 接不回来就解开绑定，按暂停显示、可以再点继续，不留一个看着正常、其实不撮合的账户。
   */
  function rejoinSession() {
    const bound = replayAccount()
    if (!bound) return
    const resumed = command(bound.id, () => resumeReplayAccount(bound.id))
    if (resumed.ok || stoppedFor(bound.id)) return
    log.warn('execution', `回放账户「${bound.name}」没能自动接回：${messageText(resumed.message)}`)
    write({
      type: 'account.update',
      account: bound.id,
      patch: { external: { provider: 'replay', ref: `${token}:paused` } },
    })
    bump()
  }

  /**
   * 结束一次回放交易（跳回实时、用户点「结束回放交易」）：挂单全撤（不看交易锁），记下结束的时刻，有过交易就让界面弹出结果。
   * 结束了就不能再继续。
   */
  function finishReplayAccount(accountId: string): GatewayResult {
    const halted = stoppedFor(accountId)
    if (halted) return halted
    const account = accountOf(accountId)
    const meta = account?.replay
    if (!account || account.source !== 'replay' || !meta)
      return reject('account', /*i18n*/ { id: 'execution.account.notReplay', message: '这不是回放交易的账户' })
    if (meta.endedAt !== null) return { ok: true, id: accountId }
    for (const order of ordersOf(accountId).filter(isLiveOrder))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
      cancelOrder(order, '回放交易结束')
    const time = Math.max(venue.now(account) ?? 0, venue.lastTime(account) ?? 0, meta.lastTime)
    const ended = write({
      type: 'account.update',
      account: accountId,
      patch: { replay: { lastTime: time, endedAt: time } },
    })
    if (!ended.ok) return reject('ledger', ended.message)
    bump(tradeCount(accountId) > 0 ? { ended: { accountId, resumable: false } } : {})
    log.info('execution', `回放交易「${account.name}」结束`)
    return { ok: true, id: accountId }
  }

  /** 删掉一次回放交易的记录（账户连同成交、委托、资金流水）：只在界面上由人做。 */
  function deleteReplayRecord(accountId: string): GatewayResult {
    const account = accountOf(accountId)
    if (!account || account.source !== 'replay')
      return reject('account', /*i18n*/ { id: 'execution.account.notReplay', message: '这不是回放交易的账户' })
    for (const order of ordersOf(accountId).filter(isLiveOrder))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      cancelOrder(order, '记录被删除')
    const deleted = ledger.action({ type: 'account.delete', account: accountId, withRecords: true }, 'ui')
    if (!deleted.ok) return reject('ledger', deleted.message)
    bump({ ended: store.state.ended?.accountId === accountId ? null : store.state.ended })
    return { ok: true }
  }

  // ---- 模拟盘账户（#1108）----

  function openPaperAccount(input: PaperAccountInput): GatewayResult {
    if (!deps.paper)
      return reject('venue', /*i18n*/ { id: 'execution.paper.noVenue', message: '这个服务没有装模拟盘场所' })
    if (input.market !== 'ashare' && input.market !== 'crypto')
      return reject('invalid', /*i18n*/ { id: 'execution.paper.badMarket', message: '市场是 A 股或加密' })
    const defaults = PAPER_DEFAULTS[input.market]
    const cash = normalize(input.initialCash)
    if (cash === null || !parseDec(cash)!.gt(0))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badStartCash', message: '起始资金要是大于 0 的十进制字符串' },
      )
    // 费率与滑点的上下限照 TSP（paper-orders.ts 的 PAPER_RATE_BOUNDS，#3044）
    const checked = checkPaperRates({
      commissionRate: input.commissionRate ?? defaults.commissionRate,
      commissionMin: input.commissionMin ?? defaults.commissionMin,
      stampRate: input.stampRate ?? defaults.stampRate,
      transferRate: input.transferRate ?? defaults.transferRate,
      slippageBps: input.slippageBps ?? defaults.slippageBps,
    })
    if (!checked.ok) return reject('invalid', checked.message)
    const rates = checked.rates
    const wanted =
      input.market === 'crypto' ? (input.fees ?? (input.commissionRate === undefined ? OKX_REGULAR_FEES : null)) : null
    const table = wanted && checkPaperFees(wanted)
    if (table && !table.ok) return reject('invalid', table.message)
    const currency = input.currency ?? defaults.currency
    const created = write({
      type: 'account.create',
      name: input.name,
      currency,
      source: 'paper',
      positionMode: 'netting',
      paper: {
        market: input.market,
        initialCash: cash,
        commissionRate: rates.commissionRate!,
        commissionMin: rates.commissionMin!,
        stampRate: rates.stampRate!,
        transferRate: rates.transferRate!,
        slippageBps: rates.slippageBps!,
        ...(table ? { fees: table.fees } : {}),
        resets: 0,
        lastResetAt: null,
      },
    })
    if (!created.ok || !created.id)
      return reject(
        'ledger',
        created.ok ? /*i18n*/ { id: 'execution.ledger.noAccountId', message: '台账没有返回账户号' } : created.message,
      )
    const paperAt = deps.paper.feed.now()
    const deposited = write({
      type: 'cashflow.add',
      account: created.id,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
      cashflows: [{ time: paperAt, kind: 'deposit', currency, amount: cash, note: '模拟盘初始资金' }],
    })
    if (!deposited.ok) log.warn('execution', `模拟盘起始资金没能记进台账：${messageText(deposited.message)}`)
    else recordInitialSnapshot(created.id, paperAt, cash, currency)
    bump()
    log.info('execution', `开了模拟盘账户「${input.name}」`)
    return { ok: true, id: created.id }
  }

  /**
   * 改模拟盘的费率与滑点（#3044，TSP update_settings）：上下限同开户，给了的项替换。台账里的旧成交不重算（费用是成交时记下的），
   * 之后的成交与估算按新值。
   */
  function updatePaperSettings(accountId: string, input: PaperSettingsInput): GatewayResult {
    const account = accountOf(accountId)
    if (!account?.paper || !deps.paper)
      return reject('account', /*i18n*/ { id: 'execution.paper.notPaper', message: '这不是模拟盘账户' })
    const checked = checkPaperRates(input)
    if (!checked.ok) return reject('invalid', checked.message)
    const table = input.fees && account.paper.market === 'crypto' ? checkPaperFees(input.fees) : null
    if (table && !table.ok) return reject('invalid', table.message)
    // 只给单一佣金率：分了档的账户回到四档同一个数，不留一个改了没用的数
    const fees = table
      ? { fees: table.fees }
      : checked.rates.commissionRate !== undefined && account.paper.fees
        ? { fees: null }
        : {}
    const patch = { ...checked.rates, ...fees }
    if (Object.keys(patch).length === 0) return { ok: true, id: accountId }
    const updated = write({ type: 'account.update', account: accountId, patch: { paper: patch } })
    if (!updated.ok) return reject('ledger', updated.message)
    if (table || checked.rates.commissionRate !== undefined || checked.rates.commissionMin !== undefined)
      rejudge(accountId)
    bump()
    log.info('execution', `改了模拟盘账户「${account.name}」的费率`)
    return { ok: true, id: accountId }
  }

  /** 重置：挂单撤掉，成交、委托、资金流水清掉，资金回到初始（台账里留一笔「重置」入金与重置次数）。 */
  function resetPaperAccount(accountId: string): GatewayResult {
    const halted = stoppedFor(accountId)
    if (halted) return halted
    const account = accountOf(accountId)
    if (!account?.paper || !deps.paper)
      return reject('account', /*i18n*/ { id: 'execution.paper.notPaper', message: '这不是模拟盘账户' })
    for (const order of ordersOf(accountId).filter(isLiveOrder))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      cancelOrder(order, '模拟盘重置')
    const meta = account.paper
    const result = transaction(() => {
      const reset = write({ type: 'account.reset', account: accountId })
      if (!reset.ok) return reset
      const resetAt = deps.paper!.feed.now()
      const deposited = write({
        type: 'cashflow.add',
        account: accountId,
        cashflows: [
          {
            time: resetAt,
            kind: 'deposit',
            currency: account.currency,
            amount: meta.initialCash,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
            note: `模拟盘重置（第 ${meta.resets + 1} 次）：资金回到初始`,
          },
        ],
      })
      if (deposited.ok) recordInitialSnapshot(accountId, resetAt, meta.initialCash, account.currency)
      return deposited
    })
    if (!result.ok) return reject('ledger', result.message)
    bump()
    log.info('execution', `重置了模拟盘账户「${account.name}」`)
    return { ok: true, id: accountId }
  }

  for (const account of ledger.queryAll({ kind: 'accounts' }) as Account[]) {
    if (account.source !== 'paper') continue
    const cancelLost = (orders: { id: string }[], reason: string) =>
      write({
        type: 'order.update',
        updates: orders.map(({ id }) => ({
          id,
          patch: { state: 'canceled' as const, endedAt: wallNow(), comment: RESTART_LOST + reason },
        })),
      })
    const every = restoreEntries(account.id)
    // 有永续仓位、没有挂单的也要接着收行情：到了强平线要平
    const perps = heldRefs(account.id).filter((ref) => hasMargin(ensureSpec(ref) ?? undefined))
    for (const ref of perps) paperVenue?.watch(account, ref)
    if (every.length === 0) continue
    // 判断不了是不是只减仓的单（没有下单意图，旧来源）不当普通挂单接着撮合：接回去可能开出反向仓位，撤掉并写原因（#3047 评审）
    const unknown = every.filter((entry) => entry.reduceOnlyKnown === false && isLiveOrder(entry))
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字
    if (unknown.length) cancelLost(unknown, '找不到这张单的下单意图，判断不了是不是只减仓，不接着撮合，撤掉')
    const entries = every.filter((entry) => !unknown.includes(entry))
    if (entries.length === 0) continue
    // 场所按品种规格撮合（价位、数量步长）：重启后的规格缓存是空的，先从台账（或品种目录）补上
    for (const entry of entries) ensureSpec(entry.instrument)
    const restored = paperVenue?.restore(rules.restore('restore', entries), account)
    if (restored?.ok) log.info('execution', `模拟盘账户「${account.name}」接回 ${entries.length} 张挂单`)
    else {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字
      const reason = `接不回场所：${restored ? messageText(restored.message) : '没有模拟盘场所'}`
      cancelLost(ordersOf(account.id).filter(isLiveOrder), reason)
    }
  }

  // ---- 读 ----

  function positions(accountId?: string): PositionView[] {
    const margins = new Map<string, AccountMarginOut>()
    const marginOf = (account: Account, row: { instrument: string; leg: string }): PositionMarginView | null => {
      const spec = specKnown(row.instrument)
      if (row.leg !== 'net' || !spec || !hasMargin(spec)) return null
      let out = margins.get(account.id)
      if (!out) {
        out = accountMargin(marginInput(account))
        margins.set(account.id, out)
      }
      const found = out.positions.find((item) => item.ref === row.instrument)
      return found ? marginViewOf(found, spec) : null
    }
    return ledger
      .derive()
      .positions(accountId)
      .map((row) => {
        const account = accountOf(row.accountId)
        const target = account ? venueFor(account) : undefined
        const last = account && target ? target.lastPrice(account, row.instrument) : null
        return {
          accountId: row.accountId,
          instrument: row.instrument,
          qty: row.qty,
          avgPrice: row.avgPrice,
          realizedPnl: row.realizedPnl,
          fees: row.fees,
          last,
          unrealized: ledger
            .derive()
            .unrealized(
              row.accountId,
              row.instrument,
              account ? notionalPrice(target, account, row.instrument).mark : null,
            ),
          margin: account && target ? marginOf(account, row) : null,
        }
      })
  }

  // ---- 保证金的读 ----

  /** 一个品种当前的杠杆与保证金模式、规则；账户不存在、不是永续合约是 null。 */
  function marginSetting(accountId: string, instrument: string): MarginSettingView | null {
    const account = accountOf(accountId)
    const spec = specKnown(instrument) ?? deps.specFor(instrument) ?? undefined
    if (!account || !hasMargin(spec)) return null
    const rules = rulesOf(instrument)
    return { ...settingOf(account, instrument), maxLeverage: rules.maxLeverage, brackets: rules.brackets }
  }

  /** 账户的保证金读数（余额、权益、可用保证金、占用）；没有场所的账户（手工、导入）是 null。 */
  function marginAccount(accountId: string): AccountMarginView | null {
    const account = accountOf(accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target) return null
    const input = marginInput(account)
    // 问到这个账户的读数就让场所订上它持仓品种的价（同 prepare 的做法）：服务重启后只有仓位、没有挂单时场所还没订，权益与可用算不出
    if (target.source !== 'replay' || deps.copy) for (const ref of heldRefs(account.id)) target.watch(account, ref)
    const { positions, ...rest } = accountMargin(input)
    // 缺一个仓位的读数就整项不给（不拿部分和冒充合计）
    const total = (pick: (row: (typeof positions)[number]) => string | null): string | null =>
      positions.some((row) => pick(row) === null)
        ? null
        : canon(positions.reduce((sum, row) => sum.plus(dec(pick(row)!)), ZERO))
    const stoppedAt = (ref: string) => target.marketNow?.(account, ref)?.stoppedAt ?? null
    const holdings = ledger
      .derive()
      .positions(account.id)
      .filter((row) => row.leg === 'net' && !dec(row.qty).isZero())
      .map((row): AccountHolding => {
        const { mark, markSource } = notionalPrice(target, account, row.instrument)
        return {
          ref: row.instrument,
          qty: row.qty,
          avgPrice: row.avgPrice,
          mark,
          markSource: mark === null ? null : markSource,
          unrealized: ledger.derive().unrealized(account.id, row.instrument, mark),
          priceStoppedAt: stoppedAt(row.instrument),
        }
      })
    const stops = holdings.flatMap((row) => row.priceStoppedAt ?? [])
    const { equity, balance } = rest
    return {
      ...rest,
      positions: positions.flatMap((row) => {
        const spec = specKnown(row.ref)
        return spec
          ? [
              {
                ref: row.ref,
                qty: row.qty,
                mark: row.mark,
                priceStoppedAt: stoppedAt(row.ref),
                ...marginViewOf(row, spec),
              },
            ]
          : []
      }),
      holdings,
      priceStoppedAt: stops.length === 0 ? null : Math.min(...stops),
      maintenance: total((row) => row.maintenanceMargin),
      unrealized:
        equity !== null && balance !== null
          ? canon(dec(equity).minus(dec(balance)))
          : holdings.some((row) => row.mark === null)
            ? null
            : canon(
                holdings.reduce(
                  (sum, row) =>
                    row.unrealized?.currency === account.currency ? sum.plus(dec(row.unrealized.amount)) : sum,
                  ZERO,
                ),
              ),
      accountId,
      currency: account.currency,
      fundsKnown: fundsKnown(account),
      spotAvailable: account.paper && fundsKnown(account) ? canon(D.max(paperAvailable(account), ZERO)) : null,
    }
  }

  /**
   * 推账户的保证金快照：先给现在的，之后任何一样变了（账户里任何一个仓位的价、成交、余额、挂单、杠杆）就整份重算再给，
   * 没变不给。价一秒能跳几十次，至多每 MARGIN_PUSH_MS 给一次，最后一次一定给到。没有这个账户给 null。
   */
  function watchMargin(accountId: string, push: (view: AccountMarginView | null) => void): () => void {
    let sent = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    let dirty = false
    let stopped = false
    const held = () =>
      JSON.stringify(
        ledger
          .derive()
          .positions(accountId)
          .map((row) => [row.instrument, row.leg, row.qty, row.avgPrice]),
      )
    let before = held()
    const send = () => {
      const view = marginAccount(accountId)
      const text = JSON.stringify(view)
      if (text === sent) return
      sent = text
      push(view)
    }
    const changed = () => {
      dirty = true
      timer ??= setTimeout(() => {
        timer = undefined
        if (!dirty) return
        dirty = false
        send()
      }, MARGIN_PUSH_MS)
    }
    // 成交改了仓位：马上推，不等下一个 100 毫秒（这一刻台账的别的通知先走完）
    const traded = () => {
      changed()
      const now = held()
      if (now === before) return
      before = now
      queueMicrotask(() => {
        if (stopped || !dirty) return
        clearTimeout(timer)
        timer = undefined
        dirty = false
        send()
      })
    }
    send()
    const stops = venues.flatMap((item) => item.onPrice?.(changed) ?? [])
    const subscriptions = [store.subscribe(changed), ledger.store.subscribe(traded)]
    return () => {
      stopped = true
      clearTimeout(timer)
      for (const stop of stops) stop()
      for (const subscription of subscriptions) subscription.unsubscribe()
    }
  }

  /**
   * 下单前的预估（面板的估算块读它）：把账户抄一份到内存里（account-copy.ts：现在的余额、每一批仓位、挂单、设置、各品种的价），
   * 在副本上用同一个网关、同一套撮合真下这张单，走一笔让它成交的行情，再读副本的保证金快照。滑点、手续费、释放的保证金、
   * 跟着撤掉的单都是真代码算的，所以等于真下单以后的快照。真账户、真台账一个字不动。
   * draft 是票据里选了、还没存进账户的保证金模式与杠杆。
   */
  async function marginEstimate(
    request: OrderRequest,
    draft?: { mode: MarginMode; leverage: number },
  ): Promise<MarginEstimate | GatewayResult> {
    const prepared = prepare(request)
    if (!('account' in prepared)) return prepared
    const { account, venue: target, spec } = prepared
    if (!hasMargin(spec))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.margin.notPerpNoMargin',
          message: '{ref} 不是 U 本位永续合约，没有保证金',
          values: { ref: spec.ref },
        },
      )
    if (draft && (!MARGIN_MODES.includes(draft.mode) || !(draft.leverage >= 1)))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.margin.badMode',
          message: '保证金模式是 {list}',
          values: { list: MARGIN_MODES.join(', ') },
        },
      )
    const last = target.lastPrice(account, spec.ref)
    if ((prepared.price ?? prepared.stopPrice ?? last) === null)
      return reject(
        'margin',
        /*i18n*/ {
          id: 'execution.margin.needsLimit',
          message: '{ref} 还没有最新价，给个限价才能估',
          values: { ref: spec.ref },
        },
      )
    const setting = settingOf(account, spec.ref)
    const leverage = Math.min(draft?.leverage ?? setting.leverage, rulesOf(spec.ref).maxLeverage)
    // 交易所账户的单不在本机撮合：只给按委托价算的名义价值与保证金
    if (account.source !== 'paper' && account.source !== 'replay') {
      const price = dec((prepared.price ?? prepared.stopPrice ?? last)!)
      const notional = price.times(dec(prepared.qty)).times(dec(spec.contractSize))
      return {
        notional: canon(notional),
        initialMargin: canon(notional.div(leverage)),
        fees: [],
        availableBefore: null,
        after: null,
      }
    }
    const before = marginAccount(account.id)
    const copy = await copyAccount({
      ledger,
      account,
      setting: { instrument: spec.ref, mode: draft?.mode ?? setting.mode, leverage },
      time: target.now(account) ?? wallNow(),
      priceOf: (ref) => {
        const now = target.marketNow?.(account, ref)
        if (now) return now
        const price = target.lastPrice(account, ref)
        return price === null ? null : { last: price, bid: null, ask: null, mark: price }
      },
    })
    const twin = createGateway({
      ledger: copy.ledger,
      storage: { getItem: () => null, setItem: () => {} },
      replay: copy.replay,
      ...(deps.paper ? { paper: { feed: copy.feed, rules: deps.paper.rules } } : {}),
      specFor: deps.specFor,
      ...(deps.marginRulesFor ? { marginRulesFor: deps.marginRulesFor } : {}),
      wallNow: copy.now,
      riskPollMs: 0,
      copy: true,
    })
    try {
      if (copy.account.source === 'replay') {
        const resumed = twin.resumeReplayAccount(account.id)
        if (!resumed.ok) return resumed
      }
      twin.margin.account(account.id)
      const placed = twin.place({ ...request, account: account.id }, 'ui')
      if (!placed.ok || !placed.id) return placed
      const fills = copy.fill(placed.id, spec.ref)
      const value = fills.reduce((sum, fill) => sum.plus(dec(fill.qty).times(dec(fill.price))), ZERO)
      const notional = value.times(dec(spec.contractSize))
      const fees = new Map<string, Dec>()
      for (const fee of fills.flatMap((fill) => fill.fees))
        fees.set(fee.currency, (fees.get(fee.currency) ?? ZERO).plus(dec(fee.amount)))
      // 副本里的价不会走：真账户里有价停住（或这个品种停了），预估就不能当现在的看
      const stops = [before?.priceStoppedAt ?? [], target.marketNow?.(account, spec.ref)?.stoppedAt ?? []].flat()
      return {
        notional: canon(notional),
        initialMargin: canon(notional.div(leverage)),
        fees: [...fees].map(([currency, amount]) => ({ currency, amount: canon(amount) })),
        availableBefore: before?.available ?? null,
        after: { ...twin.margin.account(account.id)!, priceStoppedAt: stops.length === 0 ? null : Math.min(...stops) },
      }
    } finally {
      twin.dispose()
    }
  }

  type Quote = { last: string | null; mark: string | null }
  const submitting = new Set<string>()
  /** best：等回报这段时间里对仓位最有利的价。越过保本、移动门槛又回落的，回报后照它补上。 */
  const moving = new Map<string, { latest?: Quote; best?: Quote; obsolete: boolean }>()
  function followQuote(id: string, quote: Quote, best: Quote = quote) {
    const order = orderOf(id)
    const flight = moving.get(id)
    if (flight) {
      const better = (old: string | null | undefined, now: string | null) =>
        !old || !now ? (now ?? old ?? null) : canon(order?.side === 'buy' ? D.min(old, now) : D.max(old, now))
      flight.latest = quote
      flight.best = { last: better(flight.best?.last, quote.last), mark: better(flight.best?.mark, quote.mark) }
      return
    }
    if (
      !order?.exit?.auto ||
      !isLiveOrder(order) ||
      order.triggered ||
      order.exchangeOrderId?.startsWith(HELD_PREFIX) ||
      !order.stopPrice ||
      order.exit.watching ||
      order.exit.fault ||
      submitting.has(id) ||
      deps.isUnverified?.(id) ||
      exits.isStaged(id) ||
      order.triggerPxType === 'index'
    )
      return
    const account = accountOf(order.accountId)
    if (
      !account ||
      account.positionMode === 'hedge' ||
      protectionBusy(account.id, order.instrument) ||
      !protectsPosition(account, order)
    )
      return
    const target = venueFor(account)
    const pick = (from: Quote) => parseDec(order.triggerPxType === 'mark' ? from.mark : from.last)
    const seen = pick(quote)
    const peak = pick(best)
    const spec = storedSpec(order.instrument)
    if (!target || !spec || !seen?.gt(0) || !target.check(account).ok) return
    const cost = parseDec(
      (order.parentId && orderOf(order.parentId)?.avgPrice) || heldRow(account.id, order.instrument)?.avgPrice,
    )
    const { exit } = order
    const long = order.side === 'sell'
    const [from, tick] = [dec(order.stopPrice), dec(spec.tickSize)]
    const at = (price: Dec, mark = exit) => advanceStop(mark, long, from, price, tick, cost)
    /** 按最有利的价算出来的止损，现价还没碰到它才挂得上。 */
    const placeable = (patch: ReturnType<typeof at>) =>
      patch && (long ? seen.minus(patch.stopPrice) : dec(patch.stopPrice).minus(seen)).gte(tick) ? patch : null
    const missed = () => {
      if (!peak || peak.eq(seen)) return null
      const both = placeable(at(peak))
      if (both || !exit.auto?.breakeven || !exit.auto.trailing) return both
      // 移动止损已经被现价越过时，保本那一档可能还挂得上
      const alone = placeable(at(peak, { ...exit, auto: { breakeven: exit.auto.breakeven } }))
      return alone && { ...alone, exit: { ...alone.exit, auto: exit.auto } }
    }
    const patch = missed() ?? at(seen)
    if (!patch) return
    if (dec(patch.stopPrice).eq(order.stopPrice)) {
      write({ type: 'order.update', updates: [{ id, patch: { exit: patch.exit } }] })
      return
    }
    if (amending.has(id) || target.amending?.(id)) return
    const checked = rules.amend('protection', { target, account, spec }, order, { ...patch, automatic: true })
    if (!checked.ok) return
    moving.set(id, { obsolete: false })
    const sent = sendAmend(target, id, checked.value)
    if (sent.ok && sent.update) persist(sent.update)
    if (!sent.ok || !sent.pending) moving.delete(id)
    if (!sent.ok)
      write({
        type: 'order.update',
        updates: [{ id, patch: { exit: { ...order.exit, fault: messageText(sent.message) } } }],
      })
  }
  if (!deps.copy)
    for (const target of extraVenues) {
      if (target.source === 'paper' || target.source === 'replay' || !target.onPrice) continue
      const watched = new Map<string, string[]>()
      const refresh = () => {
        watched.clear()
        for (const order of ordersOf()) {
          if (!isLiveOrder(order) || !validAutoStop(order.exit?.auto)) continue
          const account = accountOf(order.accountId)
          if (!account || account.external?.provider !== 'okx' || venueFor(account) !== target) continue
          const ids = watched.get(order.instrument)
          if (ids) ids.push(order.id)
          else watched.set(order.instrument, [order.id])
          target.watch(account, order.instrument)
        }
      }
      const subscription = ledger.store.subscribe(refresh)
      stopUpdates.push(
        target.onPrice((instrument, prices, applies) => {
          for (const id of watched.get(instrument) ?? []) {
            const account = accountOf(orderOf(id)?.accountId ?? '')
            if (account && (applies?.(account) ?? true)) followQuote(id, prices)
          }
        }),
        () => subscription.unsubscribe(),
      )
      refresh()
    }

  // 账户一连上就把它用得到的品种订好：第一张单下单那一刻才有到达价可记（#2627）。
  // 持仓可能比「已连上」晚到，所以台账变了再看一遍；算持仓不便宜，断线补回来的成交一来几万笔，等台账停下来只算一次
  if (!deps.copy) {
    const warmed = new Map<string, Set<string>>()
    const warm = () => {
      for (const account of ledger.queryAll({ kind: 'accounts' }) as Account[]) {
        const target = account.venue?.link === 'connected' && account.archivedAt === null ? venueFor(account) : null
        if (!target) {
          warmed.delete(account.id)
          continue
        }
        const refs = heldRefs(account.id)
        let done = warmed.get(account.id)
        if (!done) {
          warmed.set(account.id, (done = new Set()))
          const recent = ordersOf()
            .filter((order) => order.accountId === account.id)
            .sort((a, b) => b.createdAt - a.createdAt)
            .map((order) => order.instrument)
          refs.push(...[...new Set(recent)].slice(0, WARM_RECENT))
        }
        for (const ref of refs) {
          if (done.has(ref)) continue
          done.add(ref)
          // 在定时器里跑，抛出去会带倒整个服务；订不上只是少了到达价，下单时还会再订
          try {
            target.watch(account, ref)
          } catch (error) {
            log.warn('execution', `${ref} 的行情没能提前订上：${String(error)}`)
          }
        }
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(warm, WARM_QUIET_MS)
      ;(timer as { unref?: () => void }).unref?.()
    }
    const subscription = ledger.store.subscribe(later)
    stopUpdates.push(() => {
      clearTimeout(timer)
      subscription.unsubscribe()
    })
    warm()
  }

  function checkRequest(request: OrderRequest): GatewayResult {
    const screened = screenOrder(request, false)
    if (!('prepared' in screened)) return screened
    const { prepared } = screened
    return (marginDeferred(prepared, request.side) ? null : marginBlockFor(prepared, request.side)) ?? { ok: true }
  }

  return {
    store,
    /** 锁的状态：Agent 与界面都读这个。 */
    isLocked,
    /** 开 / 关全局交易锁（只给界面；Agent 没有这个入口）。 */
    setLocked(locked: boolean) {
      memoryLock = locked
      try {
        storage.setItem(TRADE_LOCK_KEY, locked ? '1' : '0')
      } catch {
        /* 存储不可用时只在本次会话里锁 */
      }
      bump({ locked: readLock() })
      log.info('execution', locked ? '交易已锁定' : '交易已解锁')
    },
    /** 别的标签页改了锁（storage 事件）时让界面跟上。 */
    refreshLock: () => void isLocked(),
    /** 锁或风险限额的存储读不出来的原因（reduce-only 模式下按锁着处理）；读得出来是 null。 */
    unreadable: unreadableReason,
    /** 装配了哪些场所（trading.watch 推给界面）。 */
    stoppedFor,
    venues: () =>
      venues.map((item) => {
        const reason = item.stopped?.()
        return {
          ...(reason ? { state: 'stopped' as const, reason } : { state: 'ready' as const }),
          id: item.id,
          source: item.source,
          ...(item.provider === undefined ? {} : { provider: item.provider }),
          amend: item.amendInPlace !== false,
          // 能选的有效期（#1046）：场所没声明只有 GTC（回放场所）；面板按它出选项，不写死列表
          tifs: [...(item.tifs ?? (['GTC'] as const))],
          triggerPxTypes: [...(item.triggerPxTypes ?? (['last'] as const))],
          ...(item.brackets === 'none' ? { brackets: false as const } : {}),
        }
      }),
    /** 每秒一次（服务的时钟驱动）：风控评估、待确认订单过期、重做入账后没做成的动作。 */
    tick() {
      guard.syncAll()
      sweepPending()
      if (siblingsDue.size > 0) cancelSiblings()
      if (sweepAgain.size > 0) attempt('sweep exits again', retrySweeps)
      if (exits.active()) attempt('close or reverse', exits.step)
      if (!followUpsDue) return
      followUps()
      attempt('notify', bump)
    },
    /** 入场单已经成交、该发却还没发出去的止盈止损（写库失败），每秒重试；发出去或撤了就没有了。 */
    unsentStops: () =>
      [...unsentLegs].flatMap((id) => {
        const order = orderOf(id)
        return order && isLiveOrder(order) ? [{ orderId: id, instrument: order.instrument, leg: legKeyOf(order) }] : []
      }),
    /** 待确认订单过期的清理（服务在读队列之前调）。 */
    sweepPending,
    checkReverse,
    place: (...args: Parameters<typeof place>) => command(args[0]?.account, () => place(...args)),
    placeLimitUp,
    amend: orderCommand((id, patch: Parameters<typeof amend>[1], by: By | 'engine', engine?: EngineCall) =>
      amend(id, patch, by, engine),
    ),
    checkRebuild,
    cancel: orderCommand(cancel),
    /** 引擎的委托号对应的台账委托号（只认该实例名下的），给服务回 ack、改单、撤单用。 */
    engineOrderId,
    engineBook,
    allocatePaperLots(account: string, instrument: string, instance: string, allocation: StrategyAllocation) {
      ledger.strategies().allocate(account, instrument, instance, allocation)
    },
    /** 手动挂单先平账户里策略以外的仓位，只有剩下的量会占用策略仓位。 */
    paperManualReduction(account: string, instrument: string, net: Dec) {
      const side = net.gt(0) ? 'sell' : 'buy'
      const manual = restingSameSideQty(
        ordersOf(account).filter((order) => order.by === 'human'),
        account,
        instrument,
        side,
      )
      const total = dec(netQty(account, instrument)).abs()
      return D.max(ZERO, D.min(manual, total).minus(total.minus(net.abs())))
    },
    paperPosition(account: string, instrument: string, instance: string) {
      const book = ledger.strategies().book(account, instance)
      const exposure = book?.exposure.get(instrument)
      const owner = ledger.accountById(account)
      return {
        exposure,
        working: instanceOrders(account, instance).filter((o) => o.instrument === instrument),
        net: owner ? instanceNet(owner, instrument, { instance, paperStrategy: true }) : ZERO,
      }
    },
    cancelAll: accountCommand(cancelAll),
    /** 急停用：这张挂单可能护着仓位的话，说它确不确认只减仓；确定会开仓、加仓的（或没有这张单）是 null。 */
    protection(orderId: string): { reduceOnly: boolean } | null {
      const order = orderOf(orderId)
      return order && mayProtect(order) ? { reduceOnly: reduceOnlyOf(order) === true } : null
    },
    close: (
      accountId: string,
      instrument: string,
      by: By,
      seen?: readonly SeenPosition[],
      opts?: ClosePositionOptions,
    ) => command(accountId, () => close(accountId, instrument, by, false, seen, opts)),
    reverse: (
      accountId: string,
      instrument: string,
      by: By,
      seen?: readonly SeenPosition[],
      opts?: ClosePositionOptions,
    ) => command(accountId, () => close(accountId, instrument, by, true, seen, opts)),
    /** 记进台账、还没发给场所的单（平仓以后要挂回的、反手的后一半……）。 */
    isStaged: (orderId: string) => exits.isStaged(orderId),
    /** 急停、锁着时：还没发给交易所的开仓单（反手的后一半……）不发了。 */
    dropStaged(accountId: string) {
      for (const order of ordersOf(accountId))
        if (exits.isStaged(order.id) && isLiveOrder(order) && !mayProtect(order))
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
          exits.dropStaged(order.id, '已撤销')
    },
    flatten,
    sellSpot,
    /** 平掉（反手）这个品种会撤的挂单：不经 OKX 的账户给确认框用。 */
    clearedByClose(accountId: string, instrument: string): Order[] {
      const account = accountOf(accountId)
      return account ? [...restingOn(account, instrument)].map((id) => orderOf(id)!) : []
    },
    submitPending: (...args: Parameters<typeof submitPending>) =>
      command(args[0]?.account, () => submitPending(...args)),
    submitPendingMargin,
    acceptPending(id: string) {
      const item = store.state.pending.find((entry) => entry.id === id)
      return command(item?.kind === 'margin' ? item.change.account : item?.request.account, () => acceptPending(id))
    },
    rejectPending,
    openReplayAccount,
    openPaperAccount,
    updatePaperSettings: accountCommand(updatePaperSettings),
    resetPaperAccount: accountCommand(resetPaperAccount),
    resumeReplayAccount: accountCommand(resumeReplayAccount),
    finishReplayAccount: accountCommand(finishReplayAccount),
    deleteReplayRecord: accountCommand(deleteReplayRecord),
    setProtection: accountCommand(setProtection),
    protectionCompletion: exits.completion,
    /** 挂着的入场单上挂、改、撤止盈止损（图上从委托药丸拖出 TP / SL，下单面板的改单卡）。 */
    setBrackets: orderCommand(setBrackets),
    /** 改杠杆、改保证金模式（决策记录 0026）：受交易锁和 actor 约束；Agent 走 submitPendingMargin。 */
    setLeverage: accountCommand(setLeverage),
    setMarginMode: accountCommand(setMarginMode),
    /** 现在这一段回放对应的回放账户（没结束的）。 */
    replayAccount,
    /** 现在这个回放账户撮合用的行情怎么样；null 是跟得上，或没有回放账户。 */
    replayFeed: () => {
      const account = replayAccount()
      return account?.replay ? venue.feed(account, account.replay.instrument) : null
    },
    /** 现在这一段回放里这个品种开回放账户会按什么撮合（#394）：有逐笔是 tick，没有是 bar（按 K 线估算）；没在回放是 null。 */
    replayFidelity: (instrument: string): ReplayFidelity | null => {
      const current = deps.replay.current()
      return current ? deps.replay.fidelity(current.session, instrument) : null
    },
    /** 暂停着、可以接着继续的回放交易。 */
    pausedReplayAccounts,
    /** 用户关掉结果弹窗。 */
    dismissEnded: () => bump({ ended: null }),
    positions,
    /** 回放到的最新价（来自逐笔成交）；还没有逐笔是 null，不猜。界面的下单入口显示它。 */
    quote: (accountId: string, instrument: string): string | null => {
      const account = accountOf(accountId)
      const target = account ? venueFor(account) : undefined
      return account && target ? target.lastPrice(account, instrument) : null
    },
    /**
     * 账户自己的行情，仓位簿、账户表这类按账户估值的地方用（#336）：回放账户只能用回放到的那一刻的价，
     * 返回回放到的最新价（还没有逐笔、回放已结束是 null，不猜）；没有自己行情的账户（手工、导入）返回 undefined，调用方走实时行情。
     */
    ownQuote: (accountId: string, instrument: string): string | null | undefined => {
      const account = accountOf(accountId)
      if (!account || account.source !== 'replay') return undefined
      const target = venueFor(account)
      return target ? target.lastPrice(account, instrument) : null
    },
    /**
     * 品种的计价币；认不得是 null。只读：台账里没有这个品种时直接问品种目录，不往台账里写
     * （界面渲染时调它，渲染里不能改台账；品种在第一次下单或开回放账户时才写进台账）。
     */
    specOf: (instrument: string): { ref: string; quote: string } | null => {
      const known =
        specCache.get(instrument) ??
        (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
      if (known) return known
      const input = deps.specFor(instrument)
      return input ? { ref: input.ref, quote: input.quote } : null
    },
    /** 永续合约的杠杆、保证金模式与保证金读数（决策记录 0026）。改动走 setLeverage / setMarginMode。 */
    margin: {
      setting: marginSetting,
      account: marginAccount,
      estimate: marginEstimate,
      watch: watchMargin,
    },
    /** 把请求校验一遍但不下单（界面做预检用）。 */
    check: checkRequest,
    /** 风险限额（决策记录 0021）：读（面板）、改（只经这里，界面与 Agent 共用 controller.riskAction）、状态。 */
    risk: {
      view: (accountId: string, prices?: Prices): AccountRiskView | null => {
        const account = accountOf(accountId)
        return account ? guard.view(account, prices) : null
      },
      /** 如果设了这条限额，现在的使用度（确认对话框做「马上就会越限」的提醒用）。 */
      probe: (accountId: string, limit: Limit, prices?: Prices): LimitStatus | null => {
        const account = accountOf(accountId)
        return account ? guard.probe(account, limit, prices) : null
      },
      action: guard.action,
      data: guard.data,
      status: guard.status,
      reset: guard.reset,
      /** 立刻评估一个账户（面板挂上时、测试用）。 */
      sync: (accountId: string) => {
        const account = accountOf(accountId)
        if (account && venueFor(account)) guard.sync(account)
      },
    },
    /** 场所回报写入（交易所账户的账户、委托、成交、持仓对齐，#1459）。 */
    reports,
    dispose() {
      if (poll) clearInterval(poll)
      stopWatchingReplay()
      for (const stop of stopUpdates) stop()
      stopRevision.unsubscribe()
      stopWithdrawals()
      exits.dispose()
      venue.dispose()
      for (const extra of extraVenues) extra.dispose()
    },
  }
}

export type ExecutionGateway = ReturnType<typeof createGateway>

/**
 * 批量撤单只撤哪些：side 按方向（买单 / 卖单），kind 按类型（limit 限价单、stop 止损与止损限价单），
 * orders 只撤这几张（确认框里列出的，框开着时新挂的不撤）；不给是不限。
 */
export type CancelFilter = { side?: Side; kind?: 'limit' | 'stop'; orders?: readonly string[] }
export type { AccountRiskView, MaintenanceBracket, MarginRules }

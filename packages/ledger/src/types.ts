// SPDX-License-Identifier: AGPL-3.0-only
// 交易台账的记录格式（决策记录 0014，#236）。台账只记已经发生的事：账户、品种规格、成交、委托、资金流水、批次；
// 持仓与开平仓配对不存，每次从成交算（pairing.ts）。金额、价格、数量一律是规范化的十进制字符串（num.ts），
// 库里、CSV 里、Agent 接口里都是同一个样子；时间是 UTC 毫秒。
// 字段的取舍参照（2026-10-11，其中交易所的列名为凭文档记忆，待用真实导出文件核对）：ATAS X 的 Accounts / Orders / Trades /
// Journal / Executions 列（#232 实测）、TradingView Broker API 的 Order / Position / Execution、币安 userTrades、OKX fills、
// Bybit execution、A 股券商对账单、Beancount 的批次与记账方法。
import type { ExitMark } from './legs.ts'

// 4：加了意图（intents）、策略版本（strategyVersions）、账户快照（accountSnapshots）、对账记录（reconcileRuns）四类记录，
// 委托多了三个可选字段 by / intentId / clientId，批次的 ids 多了四组（#429，决策记录 0014、调研 #428 第 3 节）；
// 3：加了标签（tags，现在只有错误类型）和交易复盘（tripReviews）两类记录（#390，决策记录 0027）；
// 2：加了剧本（playbooks）这一类记录（#238）。比当前版本旧的库按「格式对不上」处理（只读，先导出），不迁移。
export const LEDGER_FORMAT = 4

export type AccountSource = 'manual' | 'import' | 'sim' | 'replay' | 'paper' | 'live'
export const ACCOUNT_SOURCES: readonly AccountSource[] = ['manual', 'import', 'sim', 'replay', 'paper', 'live']
export type PositionMode = 'netting' | 'hedge'
export type CostMethod = 'fifo' | 'average'
export type Side = 'buy' | 'sell'
export type PositionSide = 'long' | 'short' | 'both'
/** 谁发起的写入：界面、Agent、导入器、适配器（OpenAlice 账户、交易所 API、模拟、回放）。 */
export type Origin = 'ui' | 'agent' | 'import' | `adapter:${string}`

/** 每条记录都有：写入时由存储层盖的递增版本号 rev（多标签页按它读增量）；删除是写 deletedAt 的墓碑。 */
export type Meta = { rev: number; deletedAt: number | null }

/**
 * 回放账户带的一次回放交易的设置与进度（决策记录 0017）：品种、起点、初始资金、佣金与滑点，记到的最后一刻，结束的时刻。
 * 只有回放账户有；没有这个字段的账户（手工、导入、早先建的）读成 null。lastTime 随每笔成交、每次状态变化往前推，
 * endedAt 为 null 的会话还没结束，可以接着继续。
 */
export type ReplayMeta = {
  instrument: string
  start: number
  /** 初始资金（十进制字符串）；没设就是 null。 */
  cash: string | null
  commissionRate: string
  commissionPerUnit: string
  slippageTicks: number
  limitTouchFills: boolean
  /**
   * 按 K 线估算的回放交易（这一段没有逐笔，#394、决策记录 0032）：'bar'。没有这个字段就是按逐笔撮合的。
   * 加这个字段不升格式版本（同 replay 本身）。
   */
  fidelity?: 'bar'
  lastTime: number
  /**
   * 每个品种已经撮合到哪一刻（含）：这一刻之前的行情都吃过了，接着继续从它往后吃（决策记录 0032）。没有这个字段、或没有这个品种，从 lastTime 起。
   * 加这个字段不升格式版本。
   */
  matchedTo?: Record<string, number>
  endedAt: number | null
}

/**
 * 模拟盘账户（#1108，source 'paper'）的设置：在实时行情上用虚拟资金交易，不连券商。market 定费率与规则（A 股有 T+1、涨跌停、最小单位；加密没有）。
 * 费率都是十进制字符串：commissionRate 按成交额，commissionMin 是每笔佣金的下限（0 不设），stampRate 只在卖出时收，transferRate 买卖都收。
 * resets / lastResetAt 记重置了几次、最后一次什么时候（重置清掉持仓、委托、成交，资金回初始；这两项是台账里留的痕迹）。
 */
export type PaperMeta = {
  market: 'ashare' | 'crypto'
  initialCash: string
  commissionRate: string
  commissionMin: string
  stampRate: string
  transferRate: string
  /**
   * 比例滑点（#3044，基点，「5」= 万分之 5）：市价、止损与集合竞价单的成交价按它往不利方向挪（买加卖减），A 股按最小价位取整、不越过涨跌停价。
   * 可选字段、不升格式版本：旧账户没有它，读成 0（开户时没有这一项）。改了只影响之后的成交，旧成交不重算。
   */
  slippageBps?: string
  /**
   * 加密账户按「现货 / 永续 × 挂单 / 吃单」分开的佣金率（#3255，默认取 fee-defaults.ts 的 OKX 普通档）。
   * 可选字段、不升格式版本：没有它的账户（以前开的、自己填过单一费率的）四档都按 commissionRate 收，不静默改钱。
   */
  fees?: PaperFeeTable
  resets: number
  lastResetAt: number | null
}

/** 佣金率表：品种走哪一栏（现货、永续）× 挂单还是吃单，十进制字符串。 */
export type PaperFeeTable = Record<'spot' | 'perp', Record<'maker' | 'taker', string>>

/** 保证金模式：全仓（账户里的可用资金共用）/ 逐仓（每个仓位只押自己那份保证金）。 */
export type MarginMode = 'cross' | 'isolated'
export const MARGIN_MODES: readonly MarginMode[] = ['cross', 'isolated']

/**
 * 永续合约的保证金设置，按（账户，品种）记（决策记录 0026）：保证金模式与杠杆倍数。没有记录的品种用场所规则的默认值，
 * 所以默认值不写进台账（存事实，不存派生）。只由适配器写（Gateway 的改杠杆、改保证金模式）。
 */
export type MarginSetting = { instrument: string; mode: MarginMode; leverage: number }

/** BIT 美股只读回报。持仓和委托是上游快照，成交只能来自独立的成交明细。 */
export type BitPosition = {
  symbol: string
  qty: string
  available?: string | null
  avgPrice?: string | null
}

export type BitOrder = {
  id: string
  symbol: string
  side: Side
  state: OrderState | 'pending' | 'unknown'
  type: OrderType | null
  qty: string
  price: string | null
  filledQty: string
  avgPrice: string | null
  createdAt?: number | null
  updatedAt?: number | null
}

export type BitFill = {
  id: string
  orderId: string | null
  symbol: string
  side: Side
  qty: string
  price: string
  time: number
  fee?: string | null
}

export type BitSnapshot = {
  at: number
  cash: string
  available: string | null
  equityUsd?: string | null
  positions: BitPosition[]
  orders: BitOrder[]
  fills?: BitFill[]
}

/**
 * 交易所账户（source 为 sim / live、由适配器经回报写入的那些）的通道状态与对账结果（#1459，决策记录 0006、0029）。
 * 只由适配器写。link 由服务按账户通道的连接状态写（已连 / 断开），不用时间阈值；linkAt 只给人看「从什么时候起」。
 * baselined：首次同步已做（交易所持仓与台账的差只在首次用「对账补齐」成交补上，之后不自动改）；
 * hedge：交易所账户现在是双向持仓模式（成交没有方向腿，这一版不对账，持仓以交易所为准，界面写一行说明）；
 * mismatch：最近一次快照比对里与交易所不符的品种（数量是带符号的净持仓：多为正、空为负），没有不符是空数组。
 * balances：交易所最近一次报来的余额与权益（#1660，照 NautilusTrader 的 AccountState），只存最新一份，不存历史（净值曲线另开票）；没报过是没有。
 * 加这个字段不升格式版本（同 replay、margin）：没有它的账户读成「不是交易所账户」。
 */
/** 交易所报的一份合约仓位：同一个合约的全仓、逐仓各是一份，双向持仓的多、空两条腿也各是一份。 */
export type VenuePosition = {
  instrument: string
  mode: MarginMode
  leg: 'net' | 'long' | 'short'
  /** 带符号：多为正、空为负。 */
  qty: string
  avgPrice: string | null
  /** 交易所给的强平与保证金读数，原样记，不自己算。可选字段、不升格式版本：没有它就是没报过。 */
  risk?: VenuePositionRisk
}
/** 交易所一份仓位的强平与保证金读数；没返回的那一项是 null。 */
export type VenuePositionRisk = {
  liquidationPrice: string | null
  /** 维持保证金率，1 就是 100%；跌到 1 开始强平（OKX mgnRatio）。 */
  marginRatio: string | null
  /** 占用保证金：全仓是 imr，逐仓是这个仓位自己的 margin。 */
  margin: string | null
  leverage: string | null
  /**
   * 交易所同一条回报里的标记价，和服务按它算好的强平距离（到强平价还有百分之几、差多少钱、算不算近）。界面只显示，不拿别处的最新价再算。
   * 可选字段、不升格式版本：以前同步的没有。
   */
  mark?: string | null
  distancePercent?: string | null
  distanceGap?: string | null
  level?: 'none' | 'warn' | 'danger' | 'reached'
}
export type VenueMeta = {
  link: 'connected' | 'disconnected'
  linkAt: number
  baselined: boolean
  hedge: boolean
  mismatch: { instrument: string; ours: string; theirs: string }[]
  balances?: VenueBalances | null
  /** 交易所现在报的每一份合约仓位；台账按成交算的只有净数。没报过是没有这一项。 */
  positions?: VenuePosition[]
  bit?: BitSnapshot
  /** 交易所的账户层级原值（OKX acctLv：'1' 是现货模式，不能下合约单）；没读到是没有这一项。可选字段、不升格式版本。 */
  level?: string
  /** 成交已核全到哪一刻（epoch 毫秒）：只有读全并逐笔比过才往前推，断开、重启都不改它。没核全过是没有这一项。可选字段、不升格式版本。 */
  checkedTo?: number
  /**
   * 第一次同步没读全时，期初仓位是推断在哪一刻的（epoch 毫秒）：这一刻和更早的成交已经算在期初里，不再入账。
   * 0 是读全了，没有这条界线。可选字段、不升格式版本；没有这一项是以前同步的账户。
   */
  baseAt?: number
  /** 从哪一刻开始管这个账户（epoch 毫秒）：第一次同步读成交的时刻，不管那次核没核全。可选字段、不升格式版本。 */
  managedFrom?: number
  /** 资金费已同步全到哪一刻（epoch 毫秒）：整轮资金费流水写进台账且翻完后才往前推，0 表示尚未完成首次全量同步。可选字段、不升格式版本（#2030）。 */
  fundingCheckedTo?: number
  /** 资金费分页回补未完成时的断点游标：与本轮流水同一事务落盘，断开或重启后接着翻。可选字段、不升格式版本（#2030）。 */
  fundingCursor?: VenueFundingCursor
  /** 转入转出流水已同步全到哪一刻（epoch 毫秒）：整轮转账流水写进台账且翻完后才往前推，0 表示尚未完成首次全量同步，缺省表示未同步或当前环境不支持。可选字段、不升格式版本。 */
  transferCheckedTo?: number
  /** 转入转出分页回补未完成时的断点游标：与本轮流水同一事务落盘，断开或重启后接着翻。可选字段、不升格式版本。 */
  transferCursor?: VenueFundingCursor
  /** 转入转出接口权限不足或暂时不可读（如币安 -2015、在途充提或推送补读未完成）：账户保持连接，不按缺漏流水误锁日亏，待恢复并写齐后清掉。可选字段、不升格式版本。 */
  transferUnread?: boolean
}

/** 资金费 / 转账分页回补未完成时的断点游标（#2030）：与本轮流水同一事务落盘，断开或重启后接着翻。 */
export type VenueFundingCursor = {
  /** 本轮翻页停在交易所哪一条流水号，下一轮传给 after 继续往回翻。 */
  after: string
  /** 这一轮回补要翻到哪一刻为止（epoch 毫秒）；首次全量回补不设。 */
  begin?: number
  /** 这一轮回补开始时的目标水位（epoch 毫秒）；整轮翻完后才把对应水位推到这里。 */
  targetTo: number
}

/** 交易所账户的一个币种：权益、可用、冻结（这个币种自己的数量），以及折合美元的权益。 */
export type VenueBalance = {
  ccy: string
  equity: string
  /** 现金余额（不含浮动盈亏，账户表的「余额」列）。可选字段、不升格式版本（同 balances 本身）：旧库里的没有它，读成没报过（#1689）。 */
  cash?: string
  available: string
  frozen: string
  equityUsd: string
}

/** 交易所报来的账户余额快照：at 是我们收到它的时刻；equityUsd 是交易所给的折美元总权益（没给是 null）。 */
export type VenueBalances = { at: number; equityUsd: string | null; items: VenueBalance[] }

/** 强平已判定但本步量未取完。保存该池判定时的价格，停机后也能按原依据结算。 */
export type PendingLiquidation = {
  instrument: string
  side: Side
  qty: string
  gap: boolean
  prices: { ref: string; mark: string; markSource: 'mark' | 'last' }[]
}

export type Account = Meta & {
  id: string
  name: string
  source: AccountSource
  currency: string
  positionMode: PositionMode
  costMethod: CostMethod
  /** 以后接 API / OpenAlice 时写；手工与导入的账户是 null。 */
  external: { provider: string; ref: string } | null
  /** 回放账户的回放交易设置与进度；别的账户没有。 */
  replay?: ReplayMeta | null
  /** 模拟盘账户的设置；别的账户没有。加这个字段不升格式版本（同 replay）。 */
  paper?: PaperMeta | null
  /**
   * 永续合约的保证金模式与杠杆，一个品种一条；只有改过的才有（没有这个字段的账户读成空）。
   * 加这个字段不升格式版本（同 replay）：旧库里的账户没有它，读成「都用默认」，不需要迁移。
   */
  margin?: MarginSetting[] | null
  pendingLiquidations?: PendingLiquidation[]
  /** 交易所账户的通道状态与对账结果（只由适配器写）；别的账户没有。 */
  venue?: VenueMeta | null
  archivedAt: number | null
  createdAt: number
}

export type InstrumentKind = 'spot' | 'linear' | 'inverse' | 'stock' | 'future'
export const INSTRUMENT_KINDS: readonly InstrumentKind[] = ['spot', 'linear', 'inverse', 'stock', 'future']

/**
 * 品种规格：台账自带一份快照，因为导入的品种不一定在品种目录里（目录的 Instrument 也没有合约乘数）。
 * tickSize 为 "0" 表示不知道（币安导出里没有）：不校验价位、不算跳数，不猜。
 */
export type InstrumentSpec = Meta & {
  ref: string
  kind: InstrumentKind
  base: string
  quote: string
  tickSize: string
  /** 每一个数量单位对应多少标的：币安 U 本位 1，OKX 永续是面值（张），币本位是面值（美元），股指期货是乘数。 */
  contractSize: string
  /** 数量的最小步长，"0" 表示不校验。 */
  qtyStep: string
  minQty?: string
  /**
   * 比它小的持仓数量当 0（交易所的最小可交易量，#1702）：qtyStep 是 0（不校验）的交易所品种用它认零头。
   * 可选字段、不升格式版本；没有就只按 qtyStep 认。
   */
  dustBelow?: string
  allowShort: boolean
}

/** liquidation 是强平费（只有本机模拟盘、回放会收）。 */
export type FeeKind = 'commission' | 'tax' | 'exchange' | 'liquidation' | 'other'
export const FEE_KINDS: readonly FeeKind[] = ['commission', 'tax', 'exchange', 'liquidation', 'other']
/** 扣费为正，返佣为负。 */
export type Fee = { kind: FeeKind; amount: string; currency: string }
export type Money = { currency: string; amount: string }

/**
 * 一笔成交按哪个价成交（#3044，模拟盘写）：basis 是价的来历——open_auction 开盘集合竞价、close_auction 收盘集合竞价、
 * last 盘中最新价（市价、止损触发后）、limit 限价单按限价或更好的价、liquidation 强平（raw 是触发时的标记价，没有标记价是最新价）；raw 是加滑点之前的那个价，slippageBps 是当时账户的比例滑点。
 * 逐仓限损时 price 是封顶后的入账价，原始来历不变。只有强平委托的成交用 liquidation。
 */
export type TradePricing = {
  basis: 'open_auction' | 'close_auction' | 'last' | 'limit' | 'liquidation'
  raw: string
  slippageBps: string
}

export type Trade = Meta & {
  id: string
  accountId: string
  instrument: string
  /** fill：普通成交；opening：期初持仓（券商对账单只有持仓没有历史时，用来从非零仓位开始）。 */
  kind: 'fill' | 'opening'
  side: Side
  qty: string
  price: string
  time: number
  /** 台账内递增，同一时刻多笔时的次序：先 time，再 seq，最后 id。导入保持文件行序。 */
  seq: number
  execId: string | null
  orderId: string | null
  fees: Fee[]
  liquidity: 'maker' | 'taker' | null
  positionSide: PositionSide | null
  /** 来源给的开 / 平提示，只是提示，真正的开平以配对为准。 */
  effectHint: 'open' | 'close' | null
  note: string
  playbookId: string | null
  /** 成交价的来历（模拟盘写，可选字段、不升格式版本）；别的来源没有。 */
  pricing?: TradePricing | null
  batchId: string
  origin: Origin
  /** 去重键（ledger 内唯一）；墓碑上是 null，让同一笔以后还能再导入。 */
  dedupeKey: string | null
}

export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit'
export type IcebergTrigger = {
  triggerAction: 'start'
  triggerStrategy: 'instant' | 'price' | 'rsi'
  triggerPx?: string | undefined
  triggerCond?: 'cross_up' | 'cross_down' | 'above' | 'below' | 'cross' | undefined
  timeframe?: '3m' | '5m' | '15m' | '30m' | '1H' | '4H' | '1D' | undefined
  thold?: string | undefined
  timePeriod?: '14' | undefined
}
export type SliceMethod =
  | {
      kind: 'twap'
      szLimit: string
      pxLimit: string
      timeInterval: string
      pxSpread?: string | undefined
      pxVar?: string | undefined
    }
  | {
      kind: 'smart_iceberg'
      szLimit: string
      lmtOrderNumber: string
      aggressiveness: 'radical' | 'mid' | 'conservative'
      pxLimit?: string | undefined
      triggerParams?: IcebergTrigger[] | undefined
    }
  | {
      kind: 'chase'
      chaseType?: 'distance' | 'ratio' | undefined
      chaseVal?: string | undefined
      maxChaseType?: 'distance' | 'ratio' | undefined
      maxChaseVal?: string | undefined
    }
  | { kind: 'pullback' | 'close_chase'; offsetMode: 'ticks' | 'price' | 'percent'; offset: string }
/** 本机模拟的算法单正挂着的这一片，重启时从这里接回。交易所的子单是台账里单独的委托，不在这里。 */
export type SlicePiece = { no: number; qty: string; price: string; filledQty: string; open: boolean }
export type SliceRsi = {
  previous?: number
  bucket: number
  close: number
  gain: number
  loss: number
  count: number
  last?: number
}
export type SliceRun = {
  /** 按触发条件的下标保存，重启后对象引用会变。 */
  rsi?: Record<number, SliceRsi>
  piece?: SlicePiece
  initialBest?: string
  method: SliceMethod
  endsAt?: number
  startedAt?: number
  triggered?: boolean
  /** 交易所说受理了、却没给委托号：以后查不到也不能当没送达。跟着委托存档，重启后还认得。 */
  accepted?: true
}
export function isSliceRun(value: unknown): value is SliceRun {
  return (
    !!value &&
    typeof value === 'object' &&
    'method' in value &&
    !!value.method &&
    typeof value.method === 'object' &&
    'kind' in value.method &&
    typeof value.method.kind === 'string' &&
    ['twap', 'smart_iceberg', 'chase', 'pullback', 'close_chase'].includes(value.method.kind)
  )
}
export type OrderState = 'working' | 'partial' | 'filled' | 'canceled' | 'rejected' | 'expired'
export const TERMINAL_ORDER_STATES: readonly OrderState[] = ['filled', 'canceled', 'rejected', 'expired']
/** 还没了结的委托状态：挂着、部分成交（查还挂着的单子用 query 的 states，#1275）。 */
export const LIVE_ORDER_STATES: readonly OrderState[] = ['working', 'partial']

/**
 * 谁做的这个下单决定（#429，#435 的口径；和 Origin 分开：Origin 说记录怎么进台账，by 说谁做的决定）：
 * human 人在界面上下的；assistant_approved AI 助手提的单、经人确认；strategy 下单策略自动下的（带策略编号和版本）；
 * external 台账不知道是谁下的（交易所 App、别的程序，对账时发现）。导入的成交没有意图，by 留空，不默认算人。
 */
export type IntentBy = 'human' | 'assistant_approved' | 'strategy' | 'external'
export const INTENT_BYS: readonly IntentBy[] = ['human', 'assistant_approved', 'strategy', 'external']

/** 止盈止损的触发价看哪种价：最新价、标记价、指数价（场所有才能选）。不写就是最新价。 */
export type TriggerPxType = 'last' | 'mark' | 'index'
export const TRIGGER_PX_TYPES: readonly TriggerPxType[] = ['last', 'mark', 'index']

/** 强平单上记的（#3260，只有本机模拟盘、回放写）。 */
export type LiquidationMark = {
  /** 触发时的价；source 说它是标记价还是最新价（数据源没有标记价）。 */
  mark: string
  source: 'mark' | 'last'
  /** 只减了一部分仓位。 */
  partial?: true
  /** 行情断开期间越过的强平价，恢复后按第一笔行情处理。 */
  gap?: true
  /** 穿仓：按触发价平掉还差多少钱，这部分不算用户的（成交价按破产价记）。 */
  shortfall?: string
}

export type Order = Meta & {
  slice?: SliceRun
  id: string
  accountId: string
  instrument: string
  side: Side
  type: OrderType
  tif: string | null
  qty: string
  price: string | null
  stopPrice: string | null
  /** 止盈止损腿的触发价看哪种价（可选字段、不升格式版本）；不写是最新价。 */
  triggerPxType?: TriggerPxType | null
  /** 只减仓（可选字段、不升格式版本）：止盈止损、平仓单写 true，服务重启后据此接着撮合。不写不等于「不是」，旧单没有这个字段。 */
  reduceOnly?: true
  /** 本机永续下单时还没有报价，首笔成交前须补检保证金。 */
  marginDeferred?: true
  /** 这张单是强平单（#3260）。可选字段、不升格式版本。 */
  liquidation?: LiquidationMark
  /** 止盈止损的标记：网关下单时写的，认保护单只看它（exitLegOf）；备注用户也能填。旧单没有这个字段。 */
  exit?: ExitMark
  /** 任意委托互撤组编号（ATAS #843 OCO 组）：同账户同组任一单全部成交时撤销其余活跃同组单。可选字段、不升格式版本。 */
  ocoGroupId?: string
  /** 触发即平仓（ATAS #843 Close-on-Trigger）：成交量以净仓为上限，触发成交时自动撤掉同品种竞争性非保护挂单。可选字段、不升格式版本。 */
  closeOnTrigger?: true
  /**
   * 交易所现货平仓要先撤的卖单：记在平仓单上，处理完清空。gone 是交易所确认为这次平仓撤掉了、没触发也没成交，
   * 没卖掉时只有这种才挂回。挂回的那张也用它记着顶替的是哪一张。
   */
  freed?: { id: string; gone?: true }[]
  /** 现货平仓没成、原来的止盈止损也没挂回的原因（记在平仓单上）；界面据此提醒这笔没有止损。 */
  lostStop?: string
  /** 仓位已经没了、这张单却还挂在交易所的原因（撤不掉，或者不是只减仓、到价会开新仓）；界面据此一直提醒。 */
  cancelFailed?: string
  state: OrderState
  filledQty: string
  avgPrice: string | null
  createdAt: number
  /** 回放委托改过价以后从哪一刻起重新排队：这一刻之后的行情才撮合它。没改过价没有这个字段，从 createdAt 起。可选字段、不升格式版本。 */
  activeFrom?: number
  /** 回放委托排队的号，越小越先：下单时给，改价换新号。回放暂停时几张单的时刻一样，同价谁先成交靠它。可选字段、不升格式版本。 */
  queue?: number
  /** 条件单是否已触发、仍待成交。改条件后明确写 false，旧台账可能缺字段。 */
  triggered?: boolean
  /** 触发是哪个交易日的（YYYY-MM-DD）。A 股模拟盘的触发只管当天，换了交易日按当时的价重新判断（#3490）；别的场所不写。 */
  triggeredDay?: string
  /**
   * 回放、模拟盘的限价单：true 是提交（或改价）时已经越过对手价、还没吃完，按市场价成交、收吃单费；false 是挂着；
   * 那一刻没有现在的价也是挂着。没有是还没挂出去（止损限价、随单腿等），旧单也没有。可选字段、不升格式版本。
   */
  crossing?: boolean
  endedAt: number | null
  exchangeOrderId: string | null
  /** 交易所算法单拆出来的子单：它所属的算法单号。 */
  algoId?: string
  comment: string
  /**
   * 谁决定下的这张单、指向哪条意图、发给交易所的客户端委托号（= 意图 id）。三个都是可选字段：旧来源（手工、导入、网关
   * 写意图之前下的）没有，读成「不可知」（provenance.ts），不猜。
   */
  by?: IntentBy | null
  intentId?: string | null
  clientId?: string | null
  /**
   * 父单的台账委托号（#1992）：括号单的止盈止损指着入场单，算法单（TWAP、冰山一类，以后的调度器写）的子单指着父单。
   * 没有就是顶层的单。可选字段、不升格式版本。
   */
  parentId?: string | null
  /**
   * 场所回报的过程（#1992）：发出、交易所确认、改单、部分成交、成交、撤销、拒绝，按时间先后，只增不改。
   * 由改订单的动作（适配器写）在状态与参数变化时自己记，不另有写入口；成交本身不在这里，在成交记录里（Trade.orderId）。
   * 旧来源的单没有这个字段，读成「没有过程记录」。可选字段、不升格式版本。
   */
  events?: OrderEvent[]
  batchId: string
  origin: Origin
}

export const isConditionalOrder = (order: Pick<Order, 'type' | 'triggerPxType' | 'exit'>): boolean =>
  order.type === 'stop' ||
  order.type === 'stop_limit' ||
  (order.type === 'limit' && (order.triggerPxType === 'mark' || order.exit?.leg === 'takeProfit'))

/**
 * 委托的一步过程：sent 发给场所；ack 场所确认收到（拿到交易所委托号）；amended 改了价或量；partial、filled、canceled、rejected、expired 是状态变化；
 * deferred 场所把这张单顺延到下一个时机（#3044：模拟盘的集合竞价单碰到一字涨停买不进 / 一字跌停卖不出，排到下一交易日开盘），note 写原因与第几次。
 */
export type OrderEventKind =
  | 'sent'
  | 'ack'
  | 'amended'
  | 'deferred'
  | 'partial'
  | 'filled'
  | 'canceled'
  | 'rejected'
  | 'expired'
export type OrderEvent = {
  time: number
  kind: OrderEventKind
  /** 这一步的说明：改单写原值与新值，拒绝与撤销写场所给的原因；没有就空。是存档文字，不随界面语言变。 */
  note: string
}

/** platform_cover：模拟盘、回放全仓平光时补齐余额与逐仓锁额的缺口（#3260），算进余额和收益，不算入金。 */
export type CashflowKind =
  | 'deposit'
  | 'withdraw'
  | 'funding'
  | 'interest'
  | 'dividend'
  | 'fee_adjust'
  | 'platform_cover'
  | 'other'

export type Cashflow = Meta & {
  id: string
  accountId: string
  time: number
  kind: CashflowKind
  currency: string
  /** 带符号，进账为正。 */
  amount: string
  /** 资金费必填。 */
  instrument: string | null
  note: string
  /** 交易所或外部流水编号，用于同一账户内去重（#2030）。 */
  dedupeKey?: string
  batchId: string
  origin: Origin
}

/**
 * 交易剧本（照 ATAS X Trading Journal 的 Playbooks，#232 实测：名称、图标 Emoji、说明）。成交的 playbookId 指向它；
 * 剧本是用户自己的分类，不属于某个账户，所以不挂批次。删掉剧本时，指着它的成交的 playbookId 一并清空。
 */
export type Playbook = Meta & {
  id: string
  name: string
  /** 一个表情符号，可空。 */
  icon: string
  description: string
  createdAt: number
}

/** 标签的组。第一版只有「错误」一组（用户自己建的错误类型清单）；组留着，以后加别的组不用改记录形状。 */
export type TagGroup = 'mistake'
export const TAG_GROUPS: readonly TagGroup[] = ['mistake']

/**
 * 标签（#390，决策记录 0027）：用户自己建的分类，第一版只有错误类型（group: 'mistake'，如「追高」「没止损」）。
 * 同一组里不重名；复盘用 tagIds 指着它，删标签时复盘里的引用一并清掉（同剧本）。不属于某个账户，所以不挂批次。
 */
export type Tag = Meta & {
  id: string
  group: TagGroup
  name: string
  description: string
  createdAt: number
}

/**
 * 交易复盘（#390，决策记录 0027）：对「一笔交易」（trips.ts 派生出来的，不存）写的复盘。**id 就是那一笔的稳定 id（Trip.id）**，
 * 所以一笔只能有一份复盘，同时写两份会落在同一条记录上（后写的赢，同多标签页的规则）。
 * 笔记、剧本、错误类型都是人写的；剧本是这一笔整体属于哪套打法，和成交上的 playbookId（日志页逐行的）互不影响。
 */
export type TripReview = Meta & {
  id: string
  accountId: string
  note: string
  playbookId: string | null
  tagIds: string[]
  createdAt: number
  updatedAt: number
}

/** 意图的结局：放行、拒绝、待确认后被批准 / 被拒 / 过期、发出后没有回话待核实。被拒、过期的也要记，复盘常要回答「为什么没下」。 */
export type IntentVerdict = 'allowed' | 'rejected' | 'approved' | 'declined' | 'expired' | 'unverified'
export const INTENT_VERDICTS: readonly IntentVerdict[] = [
  'allowed',
  'rejected',
  'approved',
  'declined',
  'expired',
  'unverified',
]

/** 决定那一刻取的行情快照。没有盘口就记 null（滑点显示「不可计算」，不用成交价冒充）；bid、ask 缺一个也是不完整，记 null。 */
export type Arrival = {
  time: number
  bid: string | null
  ask: string | null
  last: string | null
  /**
   * 实际用的是哪一种价（#1992，取价顺序：有盘口取买卖中间价 'mid'；否则场所最新成交价 'last'；再否则标记价 'mark'）。
   * 'mid' 时 bid、ask 有值；'last' 时 last 有值；'mark' 时 mark 有值。不用别的价冒充。
   */
  source: string
  /** 标记价（source 是 'mark' 时有）。旧记录没有这一项。 */
  mark?: string | null
  /** 这个价自己的数据时间戳（收到的时刻，UTC 毫秒）；time 与它之差就是取价时它有多旧。旧记录没有。 */
  dataTime?: number | null
}

/** 下单计划：理由、入场、止损、目标、初始风险。初始风险缺，R 倍数显示「不可计算」。 */
export type IntentPlan = {
  reason: string
  entry: string | null
  stop: string | null
  target: string | null
  initialRisk: string | null
}

/** 下单请求原样。 */
export type IntentRequest = {
  side: Side
  type: OrderType
  qty: string
  price: string | null
  stopPrice: string | null
  reduceOnly: boolean
}

/**
 * 一次下单决定（#429，调研 #428 第 3.2 节）。永久，被拒的也记。id 同时是发给交易所的 clOrdId（大小写字母数字，最长 32 位，待核对）。
 * 人工单没有策略：strategyVersionId 是 null（明写「无策略」）。
 */
export type Intent = Meta & {
  id: string
  accountId: string
  instrument: string
  /** 决定的时刻。 */
  time: number
  by: IntentBy
  /** assistant_approved：是哪个助手提的（授权键 kind:name，决策记录 0018）。 */
  agent: string | null
  /** assistant_approved：批准的人和时间。 */
  approvedBy: string | null
  approvedAt: number | null
  /** strategy：策略编号（稳定的名字）和它的版本（指向 StrategyVersion）。 */
  strategyId: string | null
  strategyVersionId: string | null
  verdict: IntentVerdict
  /** 命中的风控规则。 */
  rulesHit: string[]
  /** 被拒或被拦时网关给的原话（消息描述符，界面按语言翻；#1992）；放行的没有。可选字段、不升格式版本。 */
  reason?: Message | null
  request: IntentRequest
  arrival: Arrival | null
  plan: IntentPlan | null
  batchId: string
  origin: Origin
}

/**
 * 策略版本（#429）：代码加配置的指纹变了就是新版本。首次见到新指纹时自动登记，parentId 指向同一 strategyId 的上一个版本。
 * 参数是可读的键值，参数差按键比，不拿哈希当解释。accountId 是首次见到它的账户（批次要挂账户）。
 */
export type StrategyVersion = Meta & {
  id: string
  accountId: string
  strategyId: string
  engine: string
  fingerprint: string
  params: Record<string, string>
  parentId: string | null
  firstSeenAt: number
  batchId: string
  origin: Origin
}

/** 账户快照的来源：交易所报的数，还是台账算出来的。 */
export type SnapshotSource = 'exchange' | 'derived'
export const SNAPSHOT_SOURCES: readonly SnapshotSource[] = ['exchange', 'derived']
/** 为什么记这一条：定时、成交、账单、出入金、日切（日初净值取日切那一条）。 */
export type SnapshotReason = 'timer' | 'fill' | 'bill' | 'cashflow' | 'day_roll'
export const SNAPSHOT_REASONS: readonly SnapshotReason[] = ['timer', 'fill', 'bill', 'cashflow', 'day_roll']

/** 账户快照（#429）：某一刻的净值。实盘的历史浮盈事后补不回来，所以要尽早开始记。wallet、unrealized 交易所没报就是 null。 */
export type AccountSnapshot = Meta & {
  id: string
  accountId: string
  time: number
  equity: string
  wallet: string | null
  unrealized: string | null
  /** 计价币。 */
  currency: string
  source: SnapshotSource
  reason: SnapshotReason
  batchId: string
  origin: Origin
}

/** 对账的层：成交、账单、余额（调研 #428 第 4.2 节）。 */
export type ReconcileLayer = 'trades' | 'bills' | 'balance'
export const RECONCILE_LAYERS: readonly ReconcileLayer[] = ['trades', 'bills', 'balance']
/** ok 全对上；diff 有差异；incomplete 窗口超出交易所保留期，没法说对没对上（不记 ok）。 */
export type ReconcileStatus = 'ok' | 'diff' | 'incomplete'
export const RECONCILE_STATUSES: readonly ReconcileStatus[] = ['ok', 'diff', 'incomplete']
export type ReconcileDiffKind = 'missing' | 'extra' | 'qty' | 'price' | 'fee' | 'currency'
export const RECONCILE_DIFF_KINDS: readonly ReconcileDiffKind[] = [
  'missing',
  'extra',
  'qty',
  'price',
  'fee',
  'currency',
]
/** 一条差异：种类、我们这边的 id、交易所那边的 id、哪个字段、两边的值。 */
export type ReconcileDiff = {
  kind: ReconcileDiffKind
  ourId: string | null
  theirId: string | null
  field: string | null
  ours: string | null
  theirs: string | null
  /** 这笔成交是哪一笔（成交层的差异才有，值取交易所报的）。可选字段、不升格式版本。 */
  trade?: ReconcileTrade
  /** 手续费差异两边各自的币种；那一边没有手续费是 null。可选字段、不升格式版本。 */
  currency?: { ours: string | null; theirs: string | null }
  /** 缺的那笔台账为什么没收下（写入口的原话）。可选字段、不升格式版本。 */
  reason?: Message
}

/** 差异指着的那笔成交。orderId 是交易所的委托号（台账没有这笔成交时靠它找到原委托）。 */
export type ReconcileTrade = {
  instrument: string
  side: Side
  qty: string
  price: string
  time: number
  orderId: string | null
  /** 交易所报的手续费（付出为负），零费是 null；没有这一项是交易所没给。下一次核对拿它再比。 */
  fee?: { amount: string; currency: string } | null
}

/**
 * 没核全的原因：truncated 翻页到上限还没读完；window 断开得比交易所给的时段还久；no_spec 缺合约规格换算不了；
 * no_fee 交易所没给手续费；unreadable 成交缺关键字段读不出来；unread 还没读完，或收到过又丢掉的还没读回来（from 起）；hedge 双向持仓模式的成交不进台账。
 */
export type ReconcileGapKind = 'truncated' | 'window' | 'no_spec' | 'no_fee' | 'unreadable' | 'unread' | 'hedge'
export const RECONCILE_GAP_KINDS: readonly ReconcileGapKind[] = [
  'truncated',
  'window',
  'no_spec',
  'no_fee',
  'unreadable',
  'unread',
  'hedge',
]
/** 一个没核全的原因和它影响的成交笔数（说不出几笔是 0）。 */
export type ReconcileGap = {
  kind: ReconcileGapKind
  count: number
  instruments?: string[]
  /** 这一段（毫秒）没核、以后也核不了：window 一定有；truncated 只有第一次连上时有（那段算在期初仓位里），没有就是下次接着读。 */
  from?: number
  to?: number
  /** unread 才有：收到过、没进台账就丢掉的成交（品种:成交号），一笔一笔读回来才算补齐。 */
  fills?: string[]
}

/** 对账记录（#429）：永久，「对过账」本身也要能查。 */
export type ReconcileRun = Meta & {
  id: string
  accountId: string
  from: number
  to: number
  layer: ReconcileLayer
  status: ReconcileStatus
  /** 各类计数：我们这边几条、交易所那边几条、对上几条。 */
  counts: { ours: number; theirs: number; matched: number }
  diffs: ReconcileDiff[]
  /** 没核全的原因（status 是 incomplete 时有）。可选字段、不升格式版本。 */
  gaps?: ReconcileGap[]
  /** 这一次补进台账的成交笔数。可选字段、不升格式版本。 */
  added?: number
  /** 对账发生的时刻。 */
  at: number
  /** 调的交易所接口名。 */
  endpoint: string
  batchId: string
  origin: Origin
}

export type BatchState = 'applied' | 'pending' | 'rejected' | 'undone'
export type FileMeta = { name: string; rows: number; profile: string; timeZone: string }

/** 每次写记录的动作一条。Agent 的补录先是 pending，人工接受后才进持仓与统计；撤销一次导入就是撤这个批次。 */
export type Batch = Meta & {
  id: string
  time: number
  origin: Origin
  /** Agent 的补录：是哪个 Agent 写的（授权键 kind:name，决策记录 0018）；别的来源没有。 */
  agent?: string
  actionType: string
  accountId: string
  state: BatchState
  added: number
  skipped: number
  file: FileMeta | null
  ids: {
    trades: string[]
    orders: string[]
    cashflows: string[]
    intents: string[]
    strategyVersions: string[]
    accountSnapshots: string[]
    reconcileRuns: string[]
  }
}

export type RecordKind =
  | 'accounts'
  | 'instruments'
  | 'trades'
  | 'orders'
  | 'cashflows'
  | 'batches'
  | 'playbooks'
  | 'tags'
  | 'tripReviews'
  | 'intents'
  | 'strategyVersions'
  | 'accountSnapshots'
  | 'reconcileRuns'
export type LedgerRecords = {
  accounts: Account[]
  instruments: InstrumentSpec[]
  trades: Trade[]
  orders: Order[]
  cashflows: Cashflow[]
  batches: Batch[]
  playbooks: Playbook[]
  tags: Tag[]
  tripReviews: TripReview[]
  intents: Intent[]
  strategyVersions: StrategyVersion[]
  accountSnapshots: AccountSnapshot[]
  reconcileRuns: ReconcileRun[]
}
/** 一次写入要落的记录（全是 put；删除是带 deletedAt 的 put）。 */
export type Changes = Partial<LedgerRecords>
export const RECORD_KINDS: readonly RecordKind[] = [
  'accounts',
  'instruments',
  'trades',
  'orders',
  'cashflows',
  'batches',
  'playbooks',
  'tags',
  'tripReviews',
  'intents',
  'strategyVersions',
  'accountSnapshots',
  'reconcileRuns',
]

export const emptyRecords = (): LedgerRecords => ({
  accounts: [],
  instruments: [],
  trades: [],
  orders: [],
  cashflows: [],
  batches: [],
  playbooks: [],
  tags: [],
  tripReviews: [],
  intents: [],
  strategyVersions: [],
  accountSnapshots: [],
  reconcileRuns: [],
})

/**
 * 给用户看的文字的消息描述符（#1537、#1539）：包不引 Lingui 运行时，文字写成带 i18n 注释（行内块注释，内容是 i18n）的 `{ id, message }`，
 * Lingui 的抽取器照样抽进文案目录，应用里渲染时用 `i18n._(描述符)` 翻。id 以 `ledger.` 开头，必须是字符串字面量；message 是中文源文，占位符写 `{名字}`。
 * values 的值可以又是一条消息（如「第 3 笔：qty 要大于 0」里的「第 3 笔」），应用侧先翻里层再填进外层。
 */
export type Message = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number | Message>>
}

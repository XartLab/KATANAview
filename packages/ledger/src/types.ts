// SPDX-License-Identifier: AGPL-3.0-only
// 交易台账的记录格式（决策记录 0014，#236）。台账只记已经发生的事：账户、品种规格、成交、委托、资金流水、批次；
// 持仓与开平仓配对不存，每次从成交算（pairing.ts）。金额、价格、数量一律是规范化的十进制字符串（num.ts），
// 库里、CSV 里、Agent 接口里都是同一个样子；时间是 UTC 毫秒。
// 字段的取舍参照（2026-10-11，其中交易所的列名为凭文档记忆，待用真实导出文件核对）：ATAS X 的 Accounts / Orders / Trades /
// Journal / Executions 列（#232 实测）、TradingView Broker API 的 Order / Position / Execution、币安 userTrades、OKX fills、
// Bybit execution、A 股券商对账单、Beancount 的批次与记账方法。

// 3：加了标签（tags，现在只有错误类型）和交易复盘（tripReviews）两类记录（#390，决策记录 0027）；
// 2：加了剧本（playbooks）这一类记录（#238）。比当前版本旧的库按「格式对不上」处理（只读，先导出），不迁移。
export const LEDGER_FORMAT = 3

export type AccountSource = 'manual' | 'import' | 'sim' | 'replay' | 'live'
export const ACCOUNT_SOURCES: readonly AccountSource[] = ['manual', 'import', 'sim', 'replay', 'live']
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
  endedAt: number | null
}

/** 保证金模式：全仓（账户里的可用资金共用）/ 逐仓（每个仓位只押自己那份保证金）。 */
export type MarginMode = 'cross' | 'isolated'
export const MARGIN_MODES: readonly MarginMode[] = ['cross', 'isolated']

/**
 * 永续合约的保证金设置，按（账户，品种）记（决策记录 0026）：保证金模式与杠杆倍数。没有记录的品种用场所规则的默认值，
 * 所以默认值不写进台账（存事实，不存派生）。只由适配器写（Gateway 的改杠杆、改保证金模式）。
 */
export type MarginSetting = { instrument: string; mode: MarginMode; leverage: number }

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
  /**
   * 永续合约的保证金模式与杠杆，一个品种一条；只有改过的才有（没有这个字段的账户读成空）。
   * 加这个字段不升格式版本（同 replay）：旧库里的账户没有它，读成「都用默认」，不需要迁移。
   */
  margin?: MarginSetting[] | null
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
  allowShort: boolean
}

export type FeeKind = 'commission' | 'tax' | 'exchange' | 'other'
/** 扣费为正，返佣为负。 */
export type Fee = { kind: FeeKind; amount: string; currency: string }
export type Money = { currency: string; amount: string }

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
  batchId: string
  origin: Origin
  /** 去重键（ledger 内唯一）；墓碑上是 null，让同一笔以后还能再导入。 */
  dedupeKey: string | null
}

export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit'
export type OrderState = 'working' | 'partial' | 'filled' | 'canceled' | 'rejected' | 'expired'
export const TERMINAL_ORDER_STATES: readonly OrderState[] = ['filled', 'canceled', 'rejected', 'expired']

export type Order = Meta & {
  id: string
  accountId: string
  instrument: string
  side: Side
  type: OrderType
  tif: string | null
  qty: string
  price: string | null
  stopPrice: string | null
  state: OrderState
  filledQty: string
  avgPrice: string | null
  createdAt: number
  endedAt: number | null
  exchangeOrderId: string | null
  comment: string
  batchId: string
  origin: Origin
}

export type CashflowKind = 'deposit' | 'withdraw' | 'funding' | 'interest' | 'dividend' | 'fee_adjust' | 'other'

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
  ids: { trades: string[]; orders: string[]; cashflows: string[] }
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
})

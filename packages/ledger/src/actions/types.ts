// SPDX-License-Identifier: AGPL-3.0-only
import { type ExitMark } from '../legs.ts'
import {
  type AccountSnapshot,
  type AccountSource,
  type Arrival,
  type CashflowKind,
  type CostMethod,
  type Fee,
  type TradePricing,
  type FileMeta,
  type InstrumentKind,
  type Intent,
  type Message,
  type IntentBy,
  type IntentPlan,
  type IntentRequest,
  type IntentVerdict,
  type OrderState,
  type SliceRun,
  type LiquidationMark,
  type PendingLiquidation,
  type TriggerPxType,
  type OrderType,
  type Origin,
  type PositionMode,
  type PositionSide,
  type MarginSetting,
  type VenueMeta,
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
  type TagGroup,
} from '../types.ts'

export const MAX_ROWS = 100_000
export const MAX_ACCOUNTS = 100
export const MAX_NAME = 64
export const MAX_NOTE = 500
export const MAX_PLAYBOOKS = 200
export const MAX_TAGS = 200
/** 复盘笔记比成交备注（500 字）长：一笔交易的总结、剧本、当时怎么想的，写得下一段话。 */
export const MAX_REVIEW_NOTE = 4000
export const MAX_REVIEW_TAGS = 20
/** 一笔交易的 id 是 `账户|品种|腿|成交`（trips.ts），比一般的 id 长。 */
export const MAX_TRIP_ID = 512
export const MAX_ID = 64
/** 一个账户最多记多少个品种的保证金设置；杠杆倍数的台账层上限（具体品种能开多少倍由场所规则管，Gateway 校验）。 */
export const MAX_MARGIN_SETTINGS = 200
export const MAX_LEVERAGE = 1000
/** 允许的时钟误差：成交时间比现在晚超过这么久算在未来。 */
export const FUTURE_SKEW = 5 * 60_000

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
  slice?: SliceRun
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
  /** 见 Order.exit。 */
  exit?: ExitMark
  marginDeferred?: true
  liquidation?: LiquidationMark
  /** 见 Order.ocoGroupId。 */
  ocoGroupId?: string | null
  /** 见 Order.closeOnTrigger；true 才落字段。 */
  closeOnTrigger?: boolean
  /** 见 Order.freed；空的不落字段。 */
  freed?: { id: string; gone?: true }[]
  state: OrderState
  filledQty?: string
  avgPrice?: string | null
  createdAt: number
  endedAt?: number | null
  exchangeOrderId?: string | null
  algoId?: string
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
  slice?: SliceRun
  state?: OrderState
  filledQty?: string
  avgPrice?: string | null
  qty?: string
  price?: string | null
  stopPrice?: string | null
  exit?: ExitMark
  /** 改触发价看哪种价；null 回到最新价。 */
  triggerPxType?: TriggerPxType | null
  endedAt?: number | null
  /** 见 Order.activeFrom。 */
  activeFrom?: number
  /** 见 Order.queue。 */
  queue?: number
  /** 见 Order.triggered；false 是场所把它放回没触发（A 股换了交易日，#3490）。 */
  triggered?: boolean
  /** 见 Order.triggeredDay；没触发时自动去掉。 */
  triggeredDay?: string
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
  dedupeKey?: string | null
}

export type InstrumentInput = {
  ref: string
  kind: InstrumentKind
  base: string
  quote: string
  tickSize?: string
  contractSize?: string
  qtyStep?: string
  minQty?: string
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
        pendingLiquidations?: PendingLiquidation[]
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

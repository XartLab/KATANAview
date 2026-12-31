// SPDX-License-Identifier: AGPL-3.0-only
import type { Fee, Trip, InstrumentKind, SliceRun } from '@katanaview/ledger'
import type { RulerLine } from '../risk/drawdown-ruler'
import type {
  EngineInstance,
  EngineFill,
  EngineOrder,
  EnginePosition,
  EngineSnapshot,
} from '@katanaview/market/wire/engine'
import type { CostFill } from './execution-cost'
import type { TraceParams } from '../../ledger-tables/OrderTraceDialog'

export type BoardOrder = EngineOrder & {
  executionMethod?: CostFill['method']
  twapIntervalMs?: number
  /** 仅来自同一实例、同一账户的本机母单。场所 TWAP 的平均每笔量不能当作固定切片计划。 */
  localTwap?: { source: 'paper' | 'replay'; run: SliceRun; replayAt?: number }
  ledgerId?: string
  parentLedgerId?: string
  amended?: boolean
  amendments?: readonly { time: number; note: string }[]
  lastEvent?: string
  endTime?: number
}
export type OrderRef = Pick<BoardOrder, 'instrumentId' | 'clientOrderId'>
export type BoardFill = EngineFill & { ledgerId?: string; fromLedger?: boolean }

export type AuditRow = {
  id: string
  time: number | null
  label: string
  detail: string
  clientOrderId?: string
  instrumentId?: string
  /** 台账里是哪个账户、哪个实例的单；单号在别的账户、品种下可能重复。 */
  accountId?: string
  instanceId?: string
  trace?: TraceParams
  /** 订单追踪里的哪一步（下单意图、网关、场所、成交、入账）；引擎自己的记录没有。 */
  stage?: 'intent' | 'gate' | 'venue' | 'fill' | 'ledger'
}

// 每次只读一个来源。实例的持仓不随订单聚焦变化。
export type StrategyInstance = {
  engine: string
  catalogId: string
  catalogVersion: string
  versionDate?: string
  id: string
  name: string
  account: string
  ledgerAccountId?: string
  state: string
  /** 引擎当前明确报告的、可定位到本实例的运行异常。 */
  monitorReasons?: readonly string[]
  fillsToday?: number | null
  limits?: EngineInstance['ownLimits']
  drawdownLine?: RulerLine | null
  drawdownGap?: import('../watch-model').StopGap
  symbols: string[]
  daily?: { value: string | null; currency: string | null }
  positions: EnginePosition[]
  orders: BoardOrder[]
  fills: BoardFill[]
  fillsTruncated?: boolean
  rawQuantitySymbols?: string[]
  quantityUnits?: ReadonlyMap<string, string>
  /** 持仓数量的界面写法（见 ../held-size），键是 `品种|方向`。 */
  positionSizes?: ReadonlyMap<string, { text: string; hint?: string }>
  /** 镜像品种的计价币与种类（数量已换成基础数量）：成交没链到台账时算成本用。 */
  costSpecs?: ReadonlyMap<string, { kind: InstrumentKind; quote: string }>
  /** 统一后的品种条款，含不能确定币种或条款冲突的情况。 */
  instrumentTerms?: ReadonlyMap<string, import('../../kit/engine-symbol').EngineTerms | null>
  pricePlaces?: ReadonlyMap<string, number>
  audit: AuditRow[]
}

export type FillCost = {
  bps: string | null
  rawBps?: string
  tone?: 'up' | 'down'
  fees: Fee[]
}

export type StrategyScope = {
  orders: BoardOrder[]
  fills: BoardFill[]
  audit: AuditRow[]
  costs: Map<BoardFill, FillCost>
  fees: Fee[]
}

export type StrategyView = {
  /** 同一当前引擎帧的原始干预记录。null 表示未上报，不能从本地按钮点击推断结果。 */
  interventions?: EngineSnapshot['interventions']
  now?: number
  instances?: StrategyInstance[]
  /** 来自实例所用的同一帧。供持仓浮盈核对和原币余额查看，和实例 UTC 日报分开。 */
  positionAccount?: {
    engine: string
    env?: 'live' | 'demo'
    account: Pick<EngineSnapshot['account'], 'accountId' | 'pnl' | 'unattributed'> &
      Partial<Pick<EngineSnapshot['account'], 'balances'>>
  }
  focusIssue?: (instance: StrategyInstance, order: OrderRef) => void
  selected: StrategyInstance | null
  scope: StrategyScope
  /** 成本分析的逐笔输入：整个实例的成交，不随订单筛选缩小。 */
  costFills: CostFill[]
  instanceCosts?: ReadonlyMap<StrategyInstance, CostFill[]>
  costTrips: Trip[]
  /** 还在事后查下单前的成交价。 */
  costPending?: boolean
  failedPrices?: number
  retryPrices?: () => void
  order: OrderRef | null
  fill: BoardFill | undefined
  symbol: string | null
  empty: string
  pickOrder: (order: OrderRef | null) => void
  pickFill: (fill: BoardFill) => void
  pickSymbol: (symbol: string) => void
  trace: (params: TraceParams) => void
}

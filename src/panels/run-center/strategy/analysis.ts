// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  arrivalBook,
  canon,
  dec,
  parseDec,
  sumFees,
  traceOrder,
  type IntentVerdict,
  type Ledger,
  type TraceFill,
  type TraceStep,
} from '@katanaview/ledger'
import {
  readTraceData,
  slippageBps,
  slippageTone,
  type TraceData,
  costSource,
} from '../../ledger-tables/order-trace-view'
import { fillFees } from './analysis-engine'
import { engineSpecIndex, symbolRef } from '../../kit/engine-symbol'
import { sideName } from '../run-center-model'
import {
  fillKey,
  instanceKey,
  instanceTrips,
  matchesOrder,
  orderKey,
  tripForFill,
  type selectionFor,
} from './selection'
import type { CostFill } from './execution-cost'
import type { AuditRow, BoardFill, BoardOrder, FillCost, OrderRef, StrategyInstance, StrategyScope } from './types'

export { engineInstances } from './analysis-engine'

const venueNames = {
  sent: () => t`发单`,
  ack: () => t`确认`,
  amended: () => t`改单`,
  deferred: () => t`顺延`,
  partial: () => t`部分成交`,
  filled: () => t`全部成交`,
  canceled: () => t`撤单`,
  rejected: () => t`拒单`,
  expired: () => t`过期`,
}

// 只记有来源的事件。图表标记是追踪的展示结果，不能把它当成一次审计操作。
/** 下单前检查的结论（ledger 的 IntentVerdict）；没给规则名时写它。 */
const verdictText: Record<IntentVerdict, () => string> = {
  allowed: () => t`放行`,
  rejected: () => t`拦下`,
  approved: () => t`待确认后批准`,
  declined: () => t`待确认后被拒`,
  expired: () => t`等确认过期`,
  unverified: () => t`发出后没回话，待核实`,
}

function event(step: TraceStep, order: BoardOrder): Pick<AuditRow, 'label' | 'detail'> | null {
  switch (step.stage) {
    case 'intent':
      return step.inherited || step.time === null
        ? null
        : { label: t`策略要求下单`, detail: step.strategyId ?? order.strategyId }
    case 'gate':
      return step.verdict === 'unknown'
        ? null
        : { label: t`下单前检查`, detail: step.rules.join(' · ') || verdictText[step.verdict]() }
    case 'venue':
      return { label: venueNames[step.event](), detail: step.note || order.instrumentId }
    case 'fill':
      return { label: t`成交`, detail: `${sideName(order.orderSide)} ${step.fill.qty} @ ${step.fill.price}` }
    case 'ledger':
      return step.count === 0
        ? null
        : { label: t`入账`, detail: t`${step.count} 笔成交，共 ${step.qty}，${order.instrumentId}` }
    case 'chart':
      return null
  }
}

function fillCost(fill: BoardFill, trace?: TraceFill): FillCost {
  const fees = fillFees(fill, trace)
  if (!trace) return { bps: null, fees }
  const { slippage } = trace
  return {
    bps: slippageBps(slippage),
    rawBps: slippage.slippage.computable ? slippage.slippage.bps : undefined,
    tone: slippageTone(slippage),
    fees,
  }
}

// 历史回补与推送可能重叠。时间线和成交表按完整身份去重，保留原行对象给成交表查逐笔成本。
export function uniqueFills(rows: BoardFill[]) {
  const seen = new Set<string>()
  return rows.filter((fill) => {
    const key = fillKey(fill)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// 与费用表共用已核对的成交集合，防止只凭同一个委托编号混进其他账户或品种的记录。
function linkedTraceData(orders: BoardOrder[], fills: BoardFill[], ledger: Ledger | null): TraceData | null {
  const data = ledger && orders.some((row) => row.ledgerId) ? readTraceData(ledger) : null
  if (data) {
    const linked = new Set(fills.map((fill) => fill.ledgerId))
    data.trades = data.trades.filter((trade) => linked.has(trade.id))
    // 旧委托可能缺方向。只取唯一关联的引擎委托方向，成交仍要单独核对，不覆盖已有方向。
    if (data.orders.some((o) => o.side === undefined)) {
      data.orders = data.orders.map((o) => {
        if (o.side !== undefined) return o
        const matches = orders.filter((row) => row.ledgerId === o.id && row.instrumentId === symbolRef(o.instrument))
        const side = matches.length === 1 ? matches[0]!.orderSide : null
        return side === 'BUY' || side === 'SELL' ? { ...o, side: side === 'BUY' ? 'buy' : 'sell' } : o
      })
    }
  }
  return data
}

export function strategyScope(
  instance: StrategyInstance | null,
  filter: OrderRef | null,
  ledger: Ledger | null,
): StrategyScope {
  const focused = (row: Partial<OrderRef>) => !filter || matchesOrder(row, filter)
  const orders = instance?.orders.filter(focused) ?? []
  const audit = instance?.audit.filter(focused) ?? []
  const fills = uniqueFills(instance?.fills.filter(focused) ?? [])
  const costs = new Map<BoardFill, FillCost>()
  const traces = new Map<string, TraceFill>()
  const data = linkedTraceData(orders, fills, ledger)
  for (const order of orders) {
    const { instrumentId, clientOrderId, ledgerId } = order
    const trace = data && ledgerId ? traceOrder(ledgerId, data) : null
    if (!trace || !trace.hasEvents) {
      audit.push({
        id: `snapshot:${orderKey(order)}`,
        time: order.tsLast,
        label: t`引擎订单`,
        detail: `${order.instrumentId} · ${order.orderStatus}`,
        instrumentId,
        clientOrderId,
        trace: trace ? { orderId: trace.order.id } : undefined,
      })
    }
    if (!trace) continue
    for (const fill of trace.fills) traces.set(fill.tradeId, fill)
    trace.steps.forEach((step, index) => {
      // 镜像订单可能只有末次状态，追踪视图合成的首尾步骤不充当独立场所事件。
      if (step.stage === 'venue' && !trace.hasEvents) return
      const row = event(step, order)
      if (!row) return
      audit.push({
        ...row,
        stage: step.stage === 'chart' ? undefined : step.stage,
        id: `trace:${trace.order.id}:${index}`,
        time: step.time,
        instrumentId,
        clientOrderId,
        accountId: trace.order.accountId,
        instanceId: order.strategyId,
        trace: { orderId: trace.order.id },
      })
    })
  }

  for (const fill of fills) {
    const key = fillKey(fill)
    const trace = fill.ledgerId ? traces.get(fill.ledgerId) : undefined
    costs.set(fill, fillCost(fill, trace))
    if (!trace)
      audit.push({
        id: `fill:${key}`,
        time: fill.tsEvent,
        label: t`引擎成交`,
        detail: `${sideName(fill.orderSide)} ${fill.lastQty} @ ${fill.lastPx}`,
        instrumentId: fill.instrumentId,
        clientOrderId: fill.clientOrderId,
      })
  }
  audit.sort((a, b) => (b.time ?? -1) - (a.time ?? -1))
  return { orders, fills, audit, costs, fees: sumFees([...costs.values()].flatMap((cost) => cost.fees)) }
}

/**
 * 成本分析的逐笔输入：不随订单筛选变，整个实例的成交都在。到达价基准、合约规格只认台账里核对过的；
 * 引擎自己的成交没有到达价，缺基准照实交给 costReport 去数。
 */
export function costFillsOf(instance: StrategyInstance | null, ledger: Ledger | null): CostFill[] {
  if (!instance) return []
  const fills = uniqueFills(instance.fills)
  return costFillsFromTrace(instance, linkedTraceData(instance.orders, fills, ledger), fills)
}

// 引擎给出的子单提交中价只对本实例的同一张委托有效。事前预测的冻结中价另有用途。
function submissionMid(
  owner: BoardOrder | null | undefined,
  fill: BoardFill,
  instance: StrategyInstance,
): CostFill['bench'] {
  if (
    !owner ||
    !owner.submitMid ||
    owner.strategyId !== instance.id ||
    fill.strategyId !== instance.id ||
    owner.orderSide !== fill.orderSide ||
    (owner.venueOrderId && fill.venueOrderId && owner.venueOrderId !== fill.venueOrderId) ||
    owner.planVersion !== fill.planVersion ||
    (owner.preTrade && owner.preTrade.account !== instance.account) ||
    owner.submittedAt == null ||
    !Number.isSafeInteger(owner.submittedAt) ||
    owner.submittedAt < 0 ||
    fill.tsEvent == null ||
    owner.submittedAt > fill.tsEvent ||
    !parseDec(owner.submitMid)?.gt(0)
  )
    return null
  return { price: owner.submitMid, basis: 'mid', time: owner.submittedAt, dataTime: owner.submittedAt }
}

export function costFillsFromTrace(
  instance: StrategyInstance,
  data: TraceData | null,
  fills = uniqueFills(instance.fills),
) {
  const orders = new Map(data?.orders.map((order) => [order.id, order]))
  const trades = new Map(data?.trades.map((trade) => [trade.id, trade]))
  const specs = data ? engineSpecIndex(data.specs.values()) : null
  const methods = new Map<string, BoardOrder | null>()
  const traced = new Map<string, { order: string; bench: CostFill['bench'] } | null>()
  for (const row of instance.orders) {
    const k = orderKey(row)
    methods.set(k, methods.has(k) ? null : row)
    const order = row.ledgerId ? orders.get(row.ledgerId) : undefined
    if (
      !data ||
      !order ||
      !instance.ledgerAccountId ||
      order.accountId !== instance.ledgerAccountId ||
      symbolRef(order.instrument) !== row.instrumentId ||
      order.side?.toUpperCase() !== row.orderSide
    )
      continue
    const source = costSource(order, orders, data, instance.id)
    if (!source) continue
    const arrival = source.reference?.arrival
    const book = arrivalBook(arrival)
    const mid = book ? dec(book.bid).plus(book.ask).div(2) : null
    const bench: CostFill['bench'] =
      arrival && book && mid?.gt(0)
        ? { price: canon(mid), basis: book.basis, time: arrival.time, dataTime: arrival.dataTime ?? null }
        : null
    const key = orderKey(row)
    const seen = traced.get(order.id)
    traced.set(order.id, seen === undefined || seen?.order === key ? { order: key, bench } : null)
  }
  return fills.map((fill) => {
    const trade = fill.ledgerId ? trades.get(fill.ledgerId) : undefined
    const order = orderKey(fill)
    const entry = trade?.orderId ? traced.get(trade.orderId) : undefined
    const owner = methods.get(order)
    const found =
      trade &&
      trade.kind === 'fill' &&
      trade.deletedAt === null &&
      trade.accountId === instance.ledgerAccountId &&
      symbolRef(trade.instrument) === fill.instrumentId &&
      trade.side.toUpperCase() === fill.orderSide &&
      owner?.orderSide === fill.orderSide &&
      entry?.order === order
        ? trade
        : undefined
    // 镜像台账能确定成交归属，但可能没存到达价。只有同一笔、同价同量同刻才用子单原始中价。
    const consistent =
      !fill.ledgerId ||
      (found &&
        found.time === fill.tsEvent &&
        parseDec(found.qty)?.eq(fill.lastQty) &&
        parseDec(found.price)?.eq(fill.lastPx))
    const benchmark = (found && entry?.bench) || (consistent ? submissionMid(owner, fill, instance) : null)
    const ledgerSpec = found && specs?.get(fill.instrumentId)
    const fees = fillFees(fill, found)
    const mirrored = found ? undefined : instance.costSpecs?.get(fill.instrumentId)
    return {
      key: fillKey(fill),
      tradeId: fill.tradeId,
      order,
      method:
        owner && owner.orderSide === fill.orderSide && owner.strategyId === fill.strategyId && (!fill.ledgerId || found)
          ? owner.executionMethod
          : undefined,
      ledgerOrderId: found?.orderId ?? undefined,
      instrument: fill.instrumentId,
      side: found ? found.side : fill.orderSide === 'SELL' ? 'sell' : 'buy',
      time: found?.time ?? fill.tsEvent,
      qty: found?.qty ?? fill.lastQty,
      price: found?.price ?? fill.lastPx,
      fees: fees.length ? fees : null,
      bench: benchmark,
      spec: ledgerSpec
        ? { kind: ledgerSpec.kind, contractSize: ledgerSpec.contractSize, quote: ledgerSpec.quote }
        : mirrored
          ? { ...mirrored, contractSize: '1' }
          : null,
    }
  })
}

// ---- 没有到达价的成交：事后查服务存的逐笔成交 ----

export type PriorTradeQuery = { instrument: string; at: number }
/** 订单第一笔成交时刻之前最近的成交；查过但没有是 null，还没问到的不在表里。 */
export type PriorTradeAnswer = { price: string; time: number } | null
export const priorTradeKey = ({ instrument, at }: PriorTradeQuery) => `${instrument}\u0000${at}`

/**
 * 每张没有基准的订单一个查询点：它没有提交时间（引擎只报最后更新时间），就取这张单第一笔成交的时刻。
 * 查的是同品种、这一刻之前的最近一笔，不用成交之后的价。
 */
function anchors(fills: readonly CostFill[]) {
  const found = new Map<string, PriorTradeQuery>()
  for (const fill of fills) {
    if (fill.bench || fill.time === null) continue
    const known = found.get(fill.order)
    if (!known || fill.time < known.at) found.set(fill.order, { instrument: fill.instrument, at: fill.time })
  }
  return found
}

export function priorTradeQueries(fills: readonly CostFill[]): PriorTradeQuery[] {
  const unique = new Map<string, PriorTradeQuery>()
  for (const query of anchors(fills).values()) unique.set(priorTradeKey(query), query)
  return [...unique.values()]
}

export function applyPriorTrades(
  fills: readonly CostFill[],
  answers: ReadonlyMap<string, PriorTradeAnswer>,
): CostFill[] {
  const at = anchors(fills)
  return fills.map((fill) => {
    const query = fill.bench ? undefined : at.get(fill.order)
    const answer = query && answers.get(priorTradeKey(query))
    if (!query || answer === undefined) return fill
    if (answer === null) return { ...fill, benchMissing: 'not_stored' as const }
    return {
      ...fill,
      bench: { price: answer.price, basis: 'before_fill' as const, time: query.at, dataTime: answer.time },
    }
  })
}

// 图表和明细共用委托范围。持仓仍属整个实例，完整开平仓从未裁剪的成交核对。
export function strategyReview(
  { selected, symbol, order, fill }: ReturnType<typeof selectionFor>,
  data: Ledger | null,
) {
  const scope = strategyScope(selected, order, data)
  const trips = instanceTrips(data, selected, symbol, order)
  const focus = selected
    ? {
        symbol,
        trips,
        reviewKey: JSON.stringify([instanceKey(selected), selected.ledgerAccountId, symbol, order, fill?.tradeId]),
        selected: {
          id: selected.id,
          account: selected.account,
          positions: selected.positions,
          rawQuantitySymbols: selected.rawQuantitySymbols,
          orders: scope.orders,
          fills: scope.fills,
        },
      }
    : null
  return { scope, trips, trip: tripForFill(trips, fill), focus }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, type Dec } from './num.ts'
import { exitLegOf } from './legs.ts'
import { slippageOf, type Slippage } from './slippage.ts'
import type {
  Arrival,
  Fee,
  Intent,
  IntentBy,
  IntentVerdict,
  InstrumentSpec,
  Message,
  Order,
  OrderEventKind,
  Trade,
} from './types.ts'

// 订单全链路追踪与算法单的父子树（#1992，能力地图 3.4）。纯函数：数据由调用方给（台账里读出来的记录），这一层不拿行情、不写台账。
//
// 一笔单的链：意图（谁发起）→ 网关判定（命中的规则、被拒的原话）→ 场所回报（发出、确认、改单、撤销、拒绝）→ 逐笔成交（价、量、费）→ 台账入账 → 图上标记。
// 缺的环节读成「不可知」，不猜：旧来源的单没有意图（by 不知道，不默认算人）、没有过程记录（只有发出与结果）、没记到达价（滑点算不出）。
// 参照（只读、记出处，不抄；2026-11-15 凭文档记忆写，页面没有逐项重读，待核对）：NinjaTrader 的 Orders 与 Executions 页签、
// QuantConnect 实盘的订单事件流（Orders、Logs）、OKX 的订单详情（成交明细）。

// ---- 滑点的基准 ----

/**
 * 到达价的基准（#1992 的口径，建立在 slippage.ts 的口径上）：有买一卖一用它们的中间价（IBKR 的到达价中间价口径，见 slippage.ts）；
 * 没有盘口的用场所的最新成交价（basis 'last'），再没有用标记价（basis 'mark'；标记价不是成交价，界面要标明）。三样都没有就算不出，不拿成交价顶替。
 */
export type ArrivalBasis = 'mid' | 'last' | 'mark'
export type ArrivalBook = { bid: string; ask: string; basis: ArrivalBasis }

export function arrivalBook(arrival: Arrival | null | undefined): ArrivalBook | null {
  if (!arrival) return null
  if (arrival.bid !== null && arrival.ask !== null) return { bid: arrival.bid, ask: arrival.ask, basis: 'mid' }
  if (arrival.last !== null) return { bid: arrival.last, ask: arrival.last, basis: 'last' }
  if (arrival.mark != null) return { bid: arrival.mark, ask: arrival.mark, basis: 'mark' }
  return null
}

export function pricedIntent(intent: Intent | undefined) {
  const book = arrivalBook(intent?.arrival)
  return parseDec(book?.bid)?.gt(0) && parseDec(book?.ask)?.gt(0) ? intent : undefined
}

export type FillSlippage = { slippage: Slippage; basis: ArrivalBasis | null }

/** 一笔（或一批的均价）成交相对到达价的滑点：正 = 对我们不利（成本），负 = 有利，符号口径同 slippage.ts。 */
export function fillSlippage(
  fill: { side: 'buy' | 'sell'; price: string; qty: string },
  arrival: Arrival | null | undefined,
  spec: Pick<InstrumentSpec, 'kind' | 'contractSize'>,
): FillSlippage {
  const book = arrivalBook(arrival)
  if (!book) return { slippage: { computable: false, reason: 'no_arrival' }, basis: null }
  const slippage = slippageOf(fill, { orderType: 'market', arrival: { bid: book.bid, ask: book.ask } }, spec)
  return { slippage, basis: slippage.computable ? book.basis : null }
}

// ---- 追踪 ----

export type TraceSource = {
  orders: readonly Order[]
  trades: readonly Trade[]
  intents: ReadonlyMap<string, Intent>
  specs: ReadonlyMap<string, InstrumentSpec>
}

export type TraceFill = {
  tradeId: string
  execId: string | null
  time: number
  side: 'buy' | 'sell'
  qty: string
  price: string
  fees: Fee[]
  liquidity: Trade['liquidity']
  /** 这一笔相对到达价的滑点（到达价没记就算不出）。 */
  slippage: FillSlippage
}

export type TraceStep =
  | {
      stage: 'intent'
      time: number | null
      /** unknown：这张单没有意图记录（旧来源、手工、导入）。 */
      by: IntentBy | 'unknown'
      agent: string | null
      strategyId: string | null
      strategyVersionId: string | null
      inherited?: boolean
      parentPrice?: boolean
      arrival: Arrival | null
    }
  | { stage: 'gate'; time: number | null; verdict: IntentVerdict | 'unknown'; rules: string[]; reason: Message | null }
  | { stage: 'venue'; time: number; event: OrderEventKind; note: string }
  | { stage: 'fill'; time: number; fill: TraceFill }
  | { stage: 'ledger'; time: number | null; count: number; qty: string; avgPrice: string | null; fees: Fee[] }
  | { stage: 'chart'; time: number | null; count: number; instrument: string }

export type OrderTrace = {
  method?: NonNullable<Order['slice']>['method']['kind']
  order: Order
  steps: TraceStep[]
  fills: TraceFill[]
  /** 这张单有没有逐步的场所过程记录（旧单没有，时间线只有发出与结果）。 */
  hasEvents: boolean
}

/**
 * 场所这一段的先后：发出 → 确认 → 中间（改单、部分成交、逐笔成交，这几样按时间）→ 结束的状态。
 * 不单按时间排：场所（交易所）的时钟与我们的不一定对得上（假交易所的成交时间就是固定的另一天），按因果的阶段排才不会把成交排到发出前面。
 */
const PHASE: Record<OrderEventKind, number> = {
  sent: 0,
  ack: 1,
  amended: 2,
  deferred: 2,
  partial: 2,
  filled: 3,
  canceled: 3,
  rejected: 3,
  expired: 3,
}
const FILL_PHASE = 2

/** 一张委托的成交，按（时间、序号）排。 */
export function fillsOf(orderId: string, trades: readonly Trade[]): Trade[] {
  return trades
    .filter((trade) => trade.kind === 'fill' && trade.orderId === orderId && trade.deletedAt === null)
    .sort((a, b) => a.time - b.time || a.seq - b.seq)
}

/** 意图必须能回到同一账户、品种和方向。旧资料没有委托请求时仍核对其余身份。 */
export function intentOf(order: Order, intents: TraceSource['intents']) {
  const intent = order.intentId ? intents.get(order.intentId) : undefined
  return intent &&
    intent.deletedAt === null &&
    (intent.id === undefined || intent.id === order.intentId) &&
    intent.accountId === order.accountId &&
    intent.instrument === order.instrument &&
    (!intent.request?.side || intent.request.side === order.side)
    ? intent
    : undefined
}

// 追踪、成本和委托表沿同一条母子关系取价。策略版本只来自下单决定，不用策略名、备注或算法名猜。
export function executionOrigin(
  order: Order,
  intents: TraceSource['intents'],
  lookup: (id: string) => Order | null | undefined,
  strategy?: string,
) {
  let method: NonNullable<Order['slice']>['method']['kind'] | undefined
  let decision: Intent | undefined, reference: Intent | undefined
  const seen = new Set<string>()
  let current: Order | null | undefined = order
  while (current) {
    if (
      seen.has(current.id) ||
      current.deletedAt !== null ||
      current.accountId !== order.accountId ||
      current.instrument !== order.instrument ||
      current.side !== order.side
    )
      return null
    seen.add(current.id)
    if (current.slice) {
      if (method && method !== current.slice.method.kind) return null
      method = current.slice.method.kind
    }
    if (current.intentId) {
      const intent = intentOf(current, intents)
      if (
        !intent ||
        (strategy && intent.strategyId && intent.strategyId !== strategy) ||
        (decision?.strategyId && intent.strategyId && decision.strategyId !== intent.strategyId)
      )
        return null
      decision ??= intent
      reference ??= pricedIntent(intent)
    } else if (strategy && current.by === 'strategy' && current.comment?.trim() && current.comment.trim() !== strategy)
      return null
    if (!current.parentId) return { method, decision, reference }
    if (exitLegOf(current)) return null
    current = lookup(current.parentId)
  }
  return null
}

function originOf(order: Order, source: Pick<TraceSource, 'orders' | 'intents'>) {
  return executionOrigin(order, source.intents, (id) => source.orders.find((o) => o.id === id && o.deletedAt === null))
}

export function arrivalOf(order: Order, source: Pick<TraceSource, 'orders' | 'intents'>): Arrival | null {
  return originOf(order, source)?.reference?.arrival ?? null
}

function orderFills(order: Order, trades: readonly Trade[]) {
  return fillsOf(order.id, trades).filter(
    (t) => t.accountId === order.accountId && t.instrument === order.instrument && t.side === order.side,
  )
}

const specOf = (source: TraceSource, instrument: string): Pick<InstrumentSpec, 'kind' | 'contractSize'> =>
  source.specs.get(instrument) ?? { kind: 'linear', contractSize: '1' }

export function traceFill(
  trade: Trade,
  arrival: Arrival | null,
  spec: Pick<InstrumentSpec, 'kind' | 'contractSize'>,
): TraceFill {
  return {
    tradeId: trade.id,
    execId: trade.execId ?? null,
    time: trade.time,
    side: trade.side,
    qty: trade.qty,
    price: trade.price,
    fees: trade.fees,
    liquidity: trade.liquidity,
    slippage: fillSlippage(trade, arrival, spec),
  }
}

/** 追踪一张委托；台账里没有这张单返回 null。 */
export function traceOrder(orderId: string, source: TraceSource): OrderTrace | null {
  const matches = source.orders.filter((item) => item.id === orderId && item.deletedAt === null)
  if (matches.length !== 1) return null
  const order = matches[0]!
  const intent = intentOf(order, source.intents)
  const origin = originOf(order, source)
  const decision = intent ?? origin?.decision
  const by: IntentBy | 'unknown' = decision?.by ?? order.by ?? 'unknown'
  const arrival = origin?.reference?.arrival ?? null
  const spec = specOf(source, order.instrument)
  const fills = orderFills(order, source.trades).map((trade) => traceFill(trade, arrival, spec))

  const steps: TraceStep[] = [
    {
      stage: 'intent',
      time: decision?.time ?? null,
      by,
      agent: decision?.agent ?? null,
      strategyId: decision?.strategyId ?? null,
      strategyVersionId: decision?.strategyVersionId ?? null,
      inherited: !intent && !!decision,
      parentPrice: !!arrival && origin?.reference !== intent,
      arrival,
    },
    {
      stage: 'gate',
      time: intent?.time ?? null,
      // 有这张单就是放行过的（被拒的意图没有单，它的追踪走 traceIntent）
      verdict: intent?.verdict ?? 'unknown',
      rules: intent?.rulesHit ?? [],
      reason: intent?.reason ?? null,
    },
  ]
  const hasEvents = order.events !== undefined && order.events.length > 0
  const venue: { rank: number; time: number; step: TraceStep }[] = []
  if (hasEvents)
    for (const event of order.events!)
      venue.push({
        rank: PHASE[event.kind],
        time: event.time,
        step: { stage: 'venue', time: event.time, event: event.kind, note: event.note },
      })
  else {
    // 没有过程记录的单：只有发出与结果两步，能从委托本身读出来的
    venue.push({
      rank: PHASE.sent,
      time: order.createdAt,
      step: { stage: 'venue', time: order.createdAt, event: 'sent', note: '' },
    })
    if (order.endedAt !== null && order.state !== 'working' && order.state !== 'partial')
      venue.push({
        rank: PHASE[order.state],
        time: order.endedAt,
        step: { stage: 'venue', time: order.endedAt, event: order.state, note: '' },
      })
  }
  for (const fill of fills)
    venue.push({ rank: FILL_PHASE, time: fill.time, step: { stage: 'fill', time: fill.time, fill } })
  venue.sort((a, b) => a.rank - b.rank || a.time - b.time)
  steps.push(...venue.map((item) => item.step))

  const total = fills.reduce((sum, fill) => sum.plus(fill.qty), dec('0'))
  const notional = fills.reduce((sum, fill) => sum.plus(dec(fill.qty).times(fill.price)), dec('0'))
  const last = fills.at(-1)?.time ?? null
  steps.push({
    stage: 'ledger',
    time: last,
    count: fills.length,
    qty: canon(total),
    avgPrice: fills.length > 0 && total.gt(0) ? canon(notional.div(total)) : null,
    fees: sumFees(fills.flatMap((fill) => fill.fees)),
  })
  steps.push({ stage: 'chart', time: last, count: fills.length, instrument: order.instrument })
  return { order, steps, fills, hasEvents, method: origin?.method }
}

/** 同币种同类的费用加起来（扣费为正，返佣为负）。 */
export function sumFees(fees: readonly Fee[]): Fee[] {
  const sums = new Map<string, { fee: Fee; amount: Dec }>()
  for (const fee of fees) {
    const key = `${fee.kind}:${fee.currency}`
    const found = sums.get(key)
    if (found) found.amount = found.amount.plus(fee.amount)
    else sums.set(key, { fee, amount: dec(fee.amount) })
  }
  return [...sums.values()].map(({ fee, amount }) => ({ ...fee, amount: canon(amount) }))
}

/** 被网关拒掉的意图（没有委托）的追踪：只有前两步，没有后面的。 */
export function traceRejected(intent: Intent): TraceStep[] {
  return [
    {
      stage: 'intent',
      time: intent.time,
      by: intent.by,
      agent: intent.agent,
      strategyId: intent.strategyId,
      strategyVersionId: intent.strategyVersionId,
      arrival: intent.arrival,
    },
    {
      stage: 'gate',
      time: intent.time,
      verdict: intent.verdict,
      rules: intent.rulesHit,
      reason: intent.reason ?? null,
    },
  ]
}

// ---- 算法单的父子树 ----

export type OrderNode = {
  order: Order
  children: OrderNode[]
  /** 目标量（父单的 qty）与已成交量；有子单的父单若自己没有成交，已成交量是同向子单的合计（算法单把量拆给子单去成交）。 */
  targetQty: string
  filledQty: string
  /** 已成 ÷ 目标，0 到 1。 */
  progress: number
  avgPrice: string | null
  /** 均价相对到达价的滑点；到达价没记就算不出。 */
  slippage: FillSlippage
}

/**
 * 同向的子单合计算父单的进度：括号单的出场单是反向的、不算（出场成交不是入场的进度）。
 * 父单自己有成交（括号单的入场单）就用它自己的，不加子单，避免重复数。
 */
function rollup(order: Order, children: readonly OrderNode[], ownFilled: Dec): { filled: Dec; notional: Dec } {
  const own = ownFilled.gt(0)
  const parts = own ? [] : children.filter((child) => child.order.side === order.side)
  let filled = dec(order.filledQty)
  let notional = order.avgPrice ? filled.times(order.avgPrice) : dec('0')
  if (parts.length > 0) {
    filled = parts.reduce((sum, child) => sum.plus(child.filledQty), dec('0'))
    notional = parts.reduce(
      (sum, child) => (child.avgPrice ? sum.plus(dec(child.filledQty).times(child.avgPrice)) : sum),
      dec('0'),
    )
  }
  return { filled, notional }
}

/** 一棵（顶层单为根的）订单树；没有子单的单也是一个节点。 */
export function orderNode(order: Order, source: TraceSource): OrderNode {
  return buildNode(order, source, new Set())
}
function buildNode(order: Order, source: TraceSource, seen: Set<string>): OrderNode {
  seen.add(order.id)
  const children = source.orders
    .filter((item) => relatedChild(order, item) && !seen.has(item.id))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((child) => buildNode(child, source, seen))
  const own = orderFills(order, source.trades).reduce((sum, trade) => sum.plus(trade.qty), dec('0'))
  const { filled, notional } = rollup(order, children, own)
  const target = dec(order.qty)
  const avg = filled.gt(0) && notional.gt(0) ? notional.div(filled) : null
  const progress = target.gt(0) ? Math.min(1, Number(filled.div(target).toFixed(6))) : 0
  return {
    order,
    children,
    targetQty: order.qty,
    filledQty: canon(filled),
    progress,
    avgPrice: avg === null ? null : canon(avg),
    slippage:
      avg === null
        ? { slippage: { computable: false, reason: 'no_arrival' }, basis: null }
        : fillSlippage(
            { side: order.side, price: canon(avg), qty: canon(filled) },
            arrivalOf(order, source),
            specOf(source, order.instrument),
          ),
  }
}

const relatedChild = (parent: Order, child: Order) =>
  child.parentId === parent.id &&
  parent.deletedAt === null &&
  child.deletedAt === null &&
  parent.instrument === child.instrument &&
  parent.accountId === child.accountId

/** 顶层的单（没有父单，或父单不在台账里）。 */
export function rootOrders(orders: readonly Order[]): Order[] {
  const byId = new Map(orders.map((o) => [o.id, o]))
  return orders.filter((order) => {
    const parent = order.parentId ? byId.get(order.parentId) : undefined
    return !parent || !relatedChild(parent, order)
  })
}

/** 有子单的父单（算法单、括号单的入场单）。 */
export const hasChildren = (order: Order, orders: readonly Order[]): boolean =>
  orders.some((item) => relatedChild(order, item))

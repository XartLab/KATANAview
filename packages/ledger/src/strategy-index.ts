// SPDX-License-Identifier: AGPL-3.0-only
import type { LedgerData } from './data.ts'
import { dec, ZERO, type Dec } from './num.ts'
import { pairFills, prepare, type PairResult, type FillIn } from './pairing.ts'
import { StrategyLots, strategyLeg, type StrategyAllocation } from './strategy-lots.ts'
import type { Changes, InstrumentSpec, Order, Trade } from './types.ts'

type Position = PairResult['position']
type Exposure = {
  position: Position
  realized: Dec
  fees: Map<string, Dec>
  lots: StrategyLots
  last?: { id: string; client: string }
}
type Book = {
  orders: Map<string, Order>
  working: Map<string, Order>
  clients: Map<string, Order>
  exposure: Map<string, Exposure>
  net: Map<string, Dec>
}

function emptyBook(): Book {
  return { orders: new Map(), working: new Map(), clients: new Map(), exposure: new Map(), net: new Map() }
}

/** 只配对尚未平完的批次。历史损益已入账，不能把旧手续费再计一次。 */
function applyFill(state: Exposure, fill: FillIn, spec: InstrumentSpec, order?: Order) {
  const open: FillIn[] = state.position.lots.map((lot) => ({
    id: lot.id,
    kind: 'opening',
    side: lot.direction === 'long' ? 'buy' : 'sell',
    qty: lot.qty,
    price: lot.price,
    time: lot.time,
    seq: -1,
    fees: [],
  }))
  open.push(fill)
  const paired = pairFills(open, spec)
  state.lots.apply(dec(state.position.qty), dec(paired.position.qty), fill.price, order)
  state.last = { id: fill.id, client: order?.clientId ?? '' }
  state.position = paired.position
  for (const money of paired.realizedPnl) state.realized = state.realized.plus(money.amount)
  for (const fee of paired.fees) state.fees.set(fee.currency, (state.fees.get(fee.currency) ?? ZERO).plus(fee.amount))
}

/** 按账户、实例和委托建索引。正常追加只处理本次变化；改写旧成交或撤销批次时由台账重建。 */
export class StrategyIndex {
  private readonly accounts = new Map<string, Map<string, Book>>()
  private readonly fills = new Map<string, Trade[]>()
  private readonly totals = new Map<string, Dec>()
  private readonly seen = new Set<string>()
  private readonly last = new Map<string, Trade>()
  private readonly owners = new Map<string, Book>()
  private readonly data: LedgerData
  constructor(data: LedgerData) {
    this.data = data
    for (const order of data.orders.values()) this.order(order)
    const trades = [...data.trades.values()].sort((a, b) => a.time - b.time || a.seq - b.seq)
    for (const trade of trades) this.trade(trade)
  }

  private order(order: Order) {
    const intent = order.intentId && this.data.intents.get(order.intentId)
    if (
      !intent ||
      intent.by !== 'strategy' ||
      !intent.strategyId ||
      intent.accountId !== order.accountId ||
      this.data.batches.get(intent.batchId)?.state !== 'applied' ||
      this.data.batches.get(order.batchId)?.state !== 'applied'
    )
      return
    let accounts = this.accounts.get(order.accountId)
    if (!accounts) this.accounts.set(order.accountId, (accounts = new Map()))
    let book = accounts.get(intent.strategyId)
    if (!book) accounts.set(intent.strategyId, (book = emptyBook()))
    this.owners.set(order.id, book)
    book.orders.set(order.id, order)
    if (order.clientId) book.clients.set(order.clientId, order)
    if (order.state === 'working' || order.state === 'partial') book.working.set(order.id, order)
    else book.working.delete(order.id)
  }

  private trade(trade: Trade) {
    if (this.data.batches.get(trade.batchId)?.state !== 'applied') return
    const { instrument, accountId, orderId } = trade
    const owner = orderId ? this.owners.get(orderId) : undefined
    const sign = trade.side === 'buy' ? 1 : -1
    if (owner && orderId && trade.kind === 'fill') {
      let fills = this.fills.get(orderId)
      if (!fills) this.fills.set(orderId, (fills = []))
      fills.push(trade)
      owner.net.set(instrument, (owner.net.get(instrument) ?? ZERO).plus(dec(trade.qty).times(sign)))
    }
    if (this.data.accounts.get(accountId)?.source !== 'paper') return
    const spec = this.data.instruments.get(instrument)
    if (!spec) return
    const key = `${accountId}\0${instrument}`
    this.seen.add(trade.id)
    this.last.set(key, trade)
    const total = (this.totals.get(key) ?? ZERO).plus(prepare(trade, spec).qty.times(sign))
    this.totals.set(key, total)
    if (owner) {
      let state = owner.exposure.get(instrument)
      if (!state) {
        state = {
          position: { qty: '0', avgPrice: null, lots: [] },
          realized: ZERO,
          fees: new Map(),
          lots: new StrategyLots(),
        }
        owner.exposure.set(instrument, state)
      }
      applyFill(state, trade, spec, orderId ? owner.orders.get(orderId) : undefined)
    }
    // 每笔账户成交后收口，手平的旧仓不能在下一次同向开仓时复活。
    for (const [instance, book] of this.accounts.get(accountId) ?? []) {
      const state = book.exposure.get(instrument)
      if (!state) continue
      const allocation = this.data.strategyAllocations?.get(instance)
      if (allocation?.fill === trade.id && state.last?.id === trade.id) state.lots.restore(allocation)
      const net = dec(state.position.qty)
      if (net.isZero()) continue
      const left = net.times(total).gt(0) ? total.abs() : ZERO
      if (net.abs().lte(left)) continue
      const qty = net.abs().minus(left)
      applyFill(
        state,
        {
          ...trade,
          side: net.gt(0) ? 'sell' : 'buy',
          qty: qty.toFixed(),
          fees:
            owner || dec(trade.qty).isZero()
              ? []
              : trade.fees.map((f) => ({ ...f, amount: dec(f.amount).times(qty).div(trade.qty).toFixed() })),
        },
        spec,
      )
      if (allocation?.fill === trade.id) state.lots.restore(allocation)
    }
  }

  /** 每个实例仅保留最后一次换仓。重建索引时从该笔成交后继续逐笔扣减。 */
  allocate(account: string, instrument: string, instance: string, allocation: StrategyAllocation) {
    const state = this.book(account, instance)?.exposure.get(instrument)
    if (!state) return
    const allocations = (this.data.strategyAllocations ??= new Map())
    allocations.set(instance, allocation)
    if (state.last?.id === allocation.fill) state.lots.restore(allocation)
    else delete this.data.strategies
  }

  append(changes: Changes) {
    for (const order of changes.orders ?? []) {
      if (order.deletedAt !== null) return false
      this.order(order)
    }
    for (const t of changes.trades ?? []) {
      const last = this.last.get(`${t.accountId}\0${t.instrument}`)
      if (
        t.deletedAt !== null ||
        this.seen.has(t.id) ||
        (last && (last.time > t.time || (last.time === t.time && last.seq >= t.seq)))
      )
        return false
      this.trade(t)
    }
    return true
  }

  book(account: string, instance: string) {
    return this.accounts.get(account)?.get(instance)
  }

  /** 撮合逐张读取。同一批的保护和市价平仓共用实余量，反手最多平本实例。 */
  reduction(id: string) {
    const book = this.owners.get(id)
    const order = book?.orders.get(id)
    if (!order?.reduceOnly) return null
    const leg = strategyLeg(order.clientId)
    if (!leg || leg.kind === 'entry') return null
    const state = book?.exposure.get(order.instrument)
    const lot = leg.kind === 'reverse' ? undefined : state?.lots.get(leg.key)
    const qty = leg.kind === 'reverse' ? dec(state?.position.qty ?? '0').abs() : (lot?.qty ?? ZERO)
    return { lots: state?.lots, lot, qty }
  }

  history(instance?: string) {
    const rows: { order: Order; instance: string; fills: Trade[] }[] = []
    for (const [account, books] of this.accounts) {
      if (!this.data.accounts.has(account)) continue
      for (const [id, book] of books) {
        if (instance !== undefined && instance !== id) continue
        for (const order of book.orders.values())
          if (order.clientId) rows.push({ order, instance: id, fills: this.fills.get(order.id) ?? [] })
      }
    }
    return rows
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthSnapshot } from '@katanaview/chart'
import {
  D,
  ZERO,
  dec,
  parseDec,
  floorLot,
  paperFeeTotal,
  paperRatesFor,
  sellBalance,
  type Dec,
} from '@katanaview/ledger'
import type { RebalanceInput } from '../../ledger-tables/rebalance'
import type { simulatePlan } from './portfolio-plan'

export type SimulatedPlan = NonNullable<ReturnType<typeof simulatePlan>>
export type MatchedDepth = DepthSnapshot & { instrument: string; source: string }
type Block = 'depth' | 'price' | 'cash' | 'settlement' | 'terms'
type Level = { price: Dec; qty: Dec }
type Receipt = {
  seq: number
  id: number
  account: string
  instrument: string
  side: 'buy' | 'sell'
  qty: Dec
  price: Dec
  fee: Dec
  cash: Dec
  time: number
}
type Ladder = { source: string; time: number; bids: Level[]; asks: Level[] }

// 委托、资金和盘口只在本组件的副本中结算。申报量按整手核验，盘口逐档回报按股或最小数量单位成交。
export function copyPlan(input: RebalanceInput, plan: SimulatedPlan, base: string, feeBp: number) {
  const { target, book } = input
  const seen = new Set<string>()
  const funds = plan.accounts.map(({ account, opening }) => ({
    id: account.id,
    name: account.name,
    opening,
    cash: opening,
    fee: ZERO,
  }))
  const allowed = plan.accounts.every(({ account: a }) => {
    if (
      a.archivedAt !== null ||
      a.deletedAt !== null ||
      a.currency !== target.currency ||
      !target.accountIds.includes(a.id)
    )
      return false
    if (a.source === 'paper') return !!a.paper && !a.external
    if (
      a.source !== 'sim' ||
      !a.external?.provider ||
      !a.external.ref.startsWith(a.external.provider + ':') ||
      !a.external.ref.endsWith(':demo') ||
      a.external.ref.length <= a.external.provider.length + 6 ||
      seen.has(a.external.ref)
    )
      return false
    seen.add(a.external.ref)
    return true
  })
  if (!allowed || !parseDec(base)?.gt(0) || !Number.isFinite(feeBp) || feeBp < 0 || !plan.orders.length) return null
  if (
    target.mode !== 'weights' ||
    plan.entries.some(
      ({ row }) =>
        !parseDec(row.price)?.gt(0) ||
        !parseDec(book.specs.get(row.instrument)?.contractSize)?.gt(0) ||
        !parseDec(target.items.find((item) => item.instrument === row.instrument)?.value)?.gte(0),
    )
  )
    return null
  const orders = plan.orders.map((child, i) => {
    const { instrument, accountId, side, qty, held, available, reserved, name } = child
    const spec = book.specs.get(instrument)
    const lot = input.rules.lot(instrument)
    const account = plan.accounts.find((w) => w.account.id === accountId)?.account
    const row = plan.entries.find((e) => e.row.instrument === instrument)?.row
    const step = parseDec(lot?.step),
      minimum = parseDec(lot?.min ?? spec?.minQty ?? lot?.step)
    const multiplier = parseDec(spec?.contractSize)
    const stock = spec?.kind === 'stock'
    const remaining = sellBalance(held, reserved)
    const valid =
      account &&
      spec &&
      spec.quote === target.currency &&
      (stock || spec.kind === 'spot') &&
      step?.gt(0) &&
      minimum?.gt(0) &&
      multiplier?.gt(0) &&
      qty.gt(0) &&
      row?.trade?.side === side &&
      !row.trade.limit &&
      ((side === 'sell' && !stock && qty.eq(remaining)) ||
        floorLot(qty, step, minimum, stock && side === 'sell' ? remaining : undefined).eq(qty))
    const reason: Block | null = !valid ? 'terms' : side === 'sell' && qty.gt(available) ? 'settlement' : null
    const rates = account?.paper && spec ? paperRatesFor(account.paper, spec.kind, 'taker') : null
    return {
      id: i + 1,
      accountId,
      name,
      instrument,
      side,
      qty,
      held,
      available,
      stock,
      step: stock ? dec('1') : step,
      tick: parseDec(spec?.tickSize),
      limit: null as Dec | null,
      multiplier,
      rates,
      limits: row?.trade?.limits,
      reason: reason as Block | null,
      filled: ZERO,
      amount: ZERO,
      fee: ZERO,
      cancelled: false,
    }
  })
  const goals = plan.entries.map(({ row }) => ({
    instrument: row.instrument,
    projected: dec(row.projected),
    unit: dec(row.price!).times(book.specs.get(row.instrument)!.contractSize),
    goal: dec(target.items.find((item) => item.instrument === row.instrument)!.value).div(100),
  }))
  return {
    orders,
    funds,
    goals,
    base: dec(base),
    feeBp,
    currency: target.currency,
    confirmed: false,
    ready: false,
    books: new Map<string, Ladder>(),
    fills: [] as Receipt[],
  }
}
export type MatchingPlan = NonNullable<ReturnType<typeof copyPlan>>
type Ticket = MatchingPlan['orders'][number]
export const outstanding = (o: Ticket) => o.qty.minus(o.filled)
export const pendingMatch = (o: Ticket) => !o.cancelled && outstanding(o).gt(0)

export function matchedHolding(o: Ticket) {
  const bought = o.side === 'buy' ? o.filled : ZERO
  const sold = o.side === 'sell' ? o.filled : ZERO
  return {
    held: o.held.plus(bought).minus(sold),
    available: o.available.minus(sold).plus(o.stock ? ZERO : bought),
    locked: o.stock ? bought : ZERO,
  }
}

function levels(rows: DepthSnapshot['bids'], sign: 1 | -1) {
  return rows.flatMap(({ price, amount }, i) => {
    if (
      !Number.isFinite(price) ||
      !Number.isFinite(amount) ||
      price <= 0 ||
      amount <= 0 ||
      (i > 0 && sign * (price - rows[i - 1].price) <= 0)
    )
      return []
    return [{ price: new D(price), qty: new D(amount) }]
  })
}

export function bindPlanDepth(plan: MatchingPlan, depth: readonly MatchedDepth[]) {
  if (plan.ready) return plan
  const books = new Map<string, Ladder>()
  for (const snapshot of depth) {
    const { source, time, instrument } = snapshot
    const bids = levels(snapshot.bids, -1),
      asks = levels(snapshot.asks, 1)
    if (
      !source ||
      !Number.isSafeInteger(time) ||
      !bids.length ||
      !asks.length ||
      bids.length !== snapshot.bids.length ||
      asks.length !== snapshot.asks.length ||
      bids[0].price.gte(asks[0].price) ||
      books.has(instrument)
    )
      continue
    books.set(instrument, { source, time, bids, asks })
  }
  const orders = plan.orders.map((o) => ({
    ...o,
    reason: o.reason ?? (books.has(o.instrument) ? null : ('depth' as const)),
  }))
  return { ...plan, orders, books, ready: true }
}
export function confirmPlan(plan: MatchingPlan): MatchingPlan {
  return plan.ready && plan.orders.some((o) => !o.reason && pendingMatch(o)) ? { ...plan, confirmed: true } : plan
}
export function cancelPlan(plan: MatchingPlan, id?: number): MatchingPlan {
  if (!plan.confirmed) return plan
  return {
    ...plan,
    orders: plan.orders.map((o) =>
      pendingMatch(o) && (id === undefined || id === o.id) ? { ...o, cancelled: true } : o,
    ),
  }
}

// 同一单分多档成交，按累计成交额取费用差，最低佣金只收一次。盘口价已经含价差，不再叠加假设滑点。
function tryFill(o: Ticket, price: Dec, qty: Dec, cash: Dec, feeBp: number) {
  const value = qty.times(price).times(o.multiplier!)
  const amount = o.amount.plus(value)
  const total = o.rates ? paperFeeTotal(o.rates, o.side, amount) : amount.times(feeBp).div(10000)
  const fee = total.minus(o.fee)
  const after = cash.plus(o.side === 'buy' ? value.negated() : value).minus(fee)
  return { qty, amount, total, fee, after }
}

// 限价买单按剩余量与累计手续费差预留，市价单仍在吃档前预检，不锁住未来卖款。
function reservedBuy(o: Ticket, feeBp: number) {
  if (!pendingMatch(o) || o.side !== 'buy' || !o.limit || !o.multiplier) return ZERO
  return tryFill(o, o.limit, outstanding(o), ZERO, feeBp).after.negated()
}
export function fundLocks(plan: MatchingPlan) {
  return plan.funds.map((w) => {
    const locked = plan.orders.reduce((n, o) => (o.accountId === w.id ? n.plus(reservedBuy(o, plan.feeBp)) : n), ZERO)
    return { ...w, locked, free: w.cash?.minus(locked) ?? null }
  })
}
export function sellLock(o: Ticket) {
  return o.side === 'sell' && pendingMatch(o) && o.reason !== 'terms' && o.reason !== 'settlement'
    ? outstanding(o)
    : ZERO
}

export function amendPlan(plan: MatchingPlan, id: number, price: string): MatchingPlan {
  const o = plan.orders.find((x) => x.id === id),
    limit = parseDec(price)
  if (
    !plan.confirmed ||
    !o ||
    !pendingMatch(o) ||
    o.reason === 'settlement' ||
    o.reason === 'terms' ||
    !o.tick?.gt(0) ||
    !limit?.gt(0) ||
    !limit.mod(o.tick).isZero() ||
    limit.eq(o.limit ?? 0) ||
    (o.limits && (limit.gt(o.limits.up) || limit.lt(o.limits.down)))
  )
    return plan
  const levels = plan.books.get(o.instrument)
  if (!(o.side === 'buy' ? levels?.asks : levels?.bids)?.length) return plan
  const updated = { ...plan, orders: plan.orders.map((x) => (x === o ? { ...o, limit, reason: null } : x)) }
  const wallet = fundLocks(updated).find((w) => w.id === o.accountId)
  if (o.side === 'buy' && !wallet?.free?.gte(0)) return plan
  return updated
}

export function runPlan(plan: MatchingPlan, oneLevel: boolean): MatchingPlan {
  if (!plan.confirmed) return plan
  const orders = plan.orders.map((o) => ({ ...o }))
  const funds = plan.funds.map((w) => ({ ...w }))
  const fills = [...plan.fills]
  const books = new Map([...plan.books].map(([id, b]) => [id, { ...b, bids: [...b.bids], asks: [...b.asks] }]))
  // 委托按试算中确定的先卖后买、同价按子单顺序，所有账户消费同一份可见深度。
  outer: for (const o of orders) {
    if (!pendingMatch(o) || o.reason) continue
    const wallet = funds.find((w) => w.id === o.accountId)
    const depth = books.get(o.instrument)
    if (!wallet?.cash || !o.step || !o.multiplier || !depth) {
      o.reason = 'terms'
      continue
    }
    const buy = o.side === 'buy'
    const ladder = buy ? depth.asks : depth.bids
    while (pendingMatch(o)) {
      const best = ladder[0]
      if (!best) {
        o.reason = 'depth'
        break
      }
      const price = best.price
      if (o.limit && (buy ? price.gt(o.limit) : price.lt(o.limit))) break
      if (o.limits && (price.gt(o.limits.up) || price.lt(o.limits.down))) {
        o.reason = 'price'
        break
      }
      const room = buy ? outstanding(o) : D.min(outstanding(o), o.available.minus(o.filled))
      if (!room.gt(0)) {
        o.reason = 'settlement'
        break
      }
      const max = D.min(room, best.qty).dividedToIntegerBy(o.step)
      if (!max.gt(0)) {
        ladder.shift()
        continue
      }
      const reserved = orders.reduce(
        (sum, x) => (x !== o && x.accountId === o.accountId ? sum.plus(reservedBuy(x, plan.feeBp)) : sum),
        ZERO,
      )
      const cash: Dec = wallet.cash!.minus(reserved)
      // 首档申报不能由资金不足自动缩成零股。订单正常受理后才可按实际可见股数部分成交。
      if (buy && o.filled.isZero() && tryFill(o, price, o.qty, cash, plan.feeBp).after.lt(0)) {
        o.reason = 'cash'
        break
      }
      const fill = (size: Dec) => tryFill(o, price, size.times(o.step!), cash, plan.feeBp)
      let trade = fill(max)
      if (buy && trade.after.lt(0)) {
        let lo = ZERO,
          hi = max
        while (hi.gt(lo)) {
          const mid = lo.plus(hi).plus(1).dividedToIntegerBy(2)
          if (fill(mid).after.gte(0)) lo = mid
          else hi = mid.minus(1)
        }
        trade = fill(lo)
      }
      if (trade.qty.isZero() || trade.after.lt(0)) {
        o.reason = 'cash'
        break
      }
      o.filled = o.filled.plus(trade.qty)
      o.amount = trade.amount
      o.fee = trade.total
      wallet.cash = trade.after.plus(reserved)
      wallet.fee = wallet.fee.plus(trade.fee)
      const left = best.qty.minus(trade.qty)
      if (left.lt(o.step)) ladder.shift()
      else ladder[0] = { price, qty: left }
      fills.push({
        seq: fills.length + 1,
        id: o.id,
        account: o.name,
        instrument: o.instrument,
        side: o.side,
        price,
        qty: trade.qty,
        fee: trade.fee,
        cash: wallet.cash,
        time: depth.time,
      })
      if (oneLevel) break outer
    }
  }
  return { ...plan, books, orders, funds, fills }
}

export function matchedTargets(plan: MatchingPlan) {
  return plan.goals.map((g) => {
    const orders = plan.orders.filter((o) => o.instrument === g.instrument)
    const net = orders.reduce((n, o) => (o.side === 'buy' ? n.plus(o.filled) : n.minus(o.filled)), ZERO)
    const working = orders
      .filter(pendingMatch)
      .reduce((n, o) => (o.side === 'buy' ? n.plus(outstanding(o)) : n.minus(outstanding(o))), ZERO)
    const quantity = g.projected.plus(net)
    const weight = quantity.times(g.unit).div(plan.base)
    const gap = g.goal.times(plan.base).div(g.unit).minus(quantity)
    return { ...g, net, quantity, weight, working, gap, uncovered: gap.minus(working) }
  })
}

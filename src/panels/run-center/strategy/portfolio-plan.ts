// SPDX-License-Identifier: AGPL-3.0-only
// 只在本次试算的局部副本中结算，既不写目标和台账，也不发委托。
import {
  bookLeaves,
  buyCashNeed,
  D,
  dec,
  floorLot,
  paperFeeTotal,
  paperRatesFor,
  parseDec,
  sellBalance,
  slipPrice,
  ZERO,
  type Account,
  type Dec,
  type InstrumentSpec,
  type Side,
} from '@katanaview/ledger'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import type { RebalanceInput, RebalanceRow, RebalanceTrade } from '../../ledger-tables/rebalance'
import { engineWallet, walletDifference } from './portfolio-capital'
import { portfolioRisk, type Asset, type Constraints } from './portfolio-optimizer'
import type { StrategyView } from './types'

type Snapshot = Pick<
  AccountMarginView,
  'accountId' | 'currency' | 'spotAvailable' | 'fundsKnown' | 'priceStoppedAt' | 'reached'
>
export type PlanFunding = {
  margins?: ReadonlyMap<string, Snapshot | null>
  positionAccount?: StrategyView['positionAccount']
}

function spendable(account: Account, funding: PlanFunding) {
  // 两种口径都已经扣过挂买，不再把冻结金额减一遍。未收到模拟余额时不拿总权益或初始资金顶替。
  if (account.source === 'paper' && account.paper) {
    const view = funding.margins?.get(account.id)
    return view?.accountId === account.id &&
      view.currency === account.currency &&
      view.fundsKnown &&
      !view.reached &&
      view.priceStoppedAt === null
      ? parseDec(view.spotAvailable)
      : null
  }
  if (account.source !== 'sim' || account.venue?.link === 'disconnected' || account.venue?.mismatch.length) return null
  if (account.external?.provider === 'engine') {
    const wallets = engineWallet(account, funding.positionAccount)?.filter((row) => row.currency === account.currency)
    return wallets?.length === 1 && walletDifference(wallets[0])?.isZero() ? parseDec(wallets[0].free) : null
  }
  const wallet = account.venue?.balances?.items.filter((row) => row.ccy === account.currency)
  return account.venue?.link === 'connected' && wallet?.length === 1 ? parseDec(wallet[0].available) : null
}

function quote(account: Account, spec: InstrumentSpec, trade: RebalanceTrade, feeBp: number) {
  const raw = dec(trade.price)
  const paper = account.paper
  const terms = paper && paperRatesFor(paper, spec.kind, 'taker')
  const bps = paper?.slippageBps ?? '0'
  const limits = trade.limits && { up: dec(trade.limits.up), down: dec(trade.limits.down) }
  const { price, slippage } = slipPrice({ raw, side: trade.side, bps: dec(bps), tick: dec(spec.tickSize), limits })
  return (qty: Dec) => {
    const units = qty.times(spec.contractSize)
    const value = units.times(price)
    const fee = terms ? paperFeeTotal(terms, trade.side, value) : value.times(String(feeBp)).div(10000)
    const change = (trade.side === 'buy' ? value.negated() : value).minus(fee)
    // 网关按未取整的最不利价格预检。按跳动价位取整后也不能透支。
    const hold = trade.side === 'buy' && terms ? buyCashNeed(units, raw, { ...terms, slippageBps: bps }).need : ZERO
    return { qty, price, value, fee, slip: units.times(slippage), change, need: D.max(hold, change.negated()) }
  }
}

type Quote = ReturnType<typeof quote>
function affordable(want: Dec, step: Dec, min: Dec, cash: Dec, price: Quote) {
  const maximum = floorLot(want, step, min)
  if (maximum.isZero() || price(maximum).need.lte(cash)) return maximum
  if (price(min).need.gt(cash)) return ZERO
  // 从起报量逐步增加，最低佣金存在时不能按买得起的金额比例直接缩量。
  let lo = 0,
    hi = maximum.minus(min).dividedToIntegerBy(step).toNumber()
  while (lo < hi) {
    const mid = lo + Math.ceil((hi - lo) / 2)
    if (price(min.plus(step.times(mid))).need.lte(cash)) lo = mid
    else hi = mid - 1
  }
  return min.plus(step.times(lo))
}

type Obstacle = 'cash' | 'account' | 'opposite' | 'quantity' | 'unit' | 'limit' | 'coverage' | 'settlement' | 'stale'
type Child = ReturnType<Quote> & {
  accountId: string
  name: string
  instrument: string
  side: Side
  before: Dec
  after: Dec
  held: Dec
  reserved: Dec
  available: Dec
  pending: Dec
}

export function simulatePlan(
  input: RebalanceInput,
  rows: RebalanceRow[],
  funding: PlanFunding,
  base: string,
  assets: Asset[],
  cov: number[][],
  rules: Constraints,
  salePct: number,
) {
  const { book, target } = input
  const ids = new Set(target.accountIds)
  const members = book.accounts.filter((a) => ids.has(a.id))
  if (
    !ids.size ||
    ids.size !== target.accountIds.length ||
    members.length !== ids.size ||
    members.some(
      (a) =>
        a.archivedAt !== null ||
        a.deletedAt !== null ||
        a.currency !== target.currency ||
        (a.source !== 'paper' && a.source !== 'sim'),
    )
  )
    return null
  if (!(salePct >= 0 && salePct <= 100) || !Number.isFinite(rules.feeBp) || rules.feeBp < 0 || !parseDec(base)?.gt(0))
    return null
  const accounts = members.map((account) => {
    const opening = spendable(account, funding)
    return { account, opening, cash: opening?.gte(0) ? opening : null, fee: ZERO, bought: ZERO, sold: ZERO, slip: ZERO }
  })
  const leaves = bookLeaves({
    ...book,
    positions: book.positions.filter((p) => ids.has(p.accountId)),
    liveOrders: book.liveOrders.filter((o) => ids.has(o.accountId)),
  })
  const orders: Child[] = []
  const bySymbol = new Map(rows.map((row) => [row.instrument, row]))
  const entries = target.items.map(({ instrument }) => {
    const row = bySymbol.get(instrument)!
    const held = leaves.filter((leaf) => leaf.instrument === instrument)
    const reserved = held.reduce((n, l) => n.plus(l.reserved), ZERO)
    const sellable = held.reduce((n, l) => n.plus(sellBalance(dec(l.avail), dec(l.reserved))), ZERO)
    return { row, filled: ZERO, weight: row.projectedWeight!, reserved, sellable, issues: new Set<Obstacle>() }
  })
  for (const side of ['sell', 'buy'] as const)
    for (const entry of entries) {
      const { row, issues } = entry
      const { instrument, trade } = row
      if (!trade) {
        if (row.noTrade === 'noAvail') issues.add('settlement')
        if (row.noTrade === 'lessThanLot') issues.add('quantity')
        continue
      }
      if (trade.side !== side) continue
      if (trade.limit) {
        issues.add('limit')
        continue
      }
      if (trade.capped) issues.add('settlement')
      const spec = book.specs.get(instrument)
      const lot = input.rules.lot(instrument)
      const step = parseDec(lot?.step),
        min = parseDec(lot?.min ?? spec?.minQty ?? lot?.step)
      if (
        !spec ||
        !['stock', 'spot'].includes(spec.kind) ||
        spec.quote !== target.currency ||
        !step?.gt(0) ||
        !min?.gt(0) ||
        !parseDec(spec.contractSize)?.gt(0) ||
        !parseDec(trade.price)?.gt(0)
      ) {
        issues.add('unit')
        continue
      }
      const requested = dec(trade.qty)
      let left = side === 'buy' ? requested : requested.times(String(salePct)).div(100)
      if (left.lt(requested)) issues.add('coverage')
      // 卖单沿用再平衡台分配的各户可卖上限。买单先满足原分配，再把余量分给同一目标中尚有资金的账户。
      const volume = new Map(trade.allocations.map((p) => [p.accountId, dec(p.qty)]))
      const blocked = new Set<Obstacle>()
      const candidates = accounts.flatMap((wallet) => {
        const { account, cash } = wallet
        const wanted = volume.get(account.id) ?? ZERO
        if (side === 'sell' && wanted.isZero()) return []
        if (!cash || (account.paper && (account.paper.market === 'ashare') !== (spec.kind === 'stock'))) {
          blocked.add('account')
          return []
        }
        const parts = leaves.filter((leaf) => leaf.account.id === account.id && leaf.instrument === instrument)
        const leaf = parts[0]
        if (
          parts.length > 1 ||
          leaf?.stoppedAt != null ||
          leaf?.account.stale ||
          leaf?.account.mismatch.has(instrument)
        ) {
          blocked.add('stale')
          return []
        }
        if (account.source === 'sim' && account.external?.provider !== 'engine' && !leaf) {
          blocked.add('account')
          return []
        }
        if (
          book.liveOrders.some(
            (o) =>
              o.accountId === account.id &&
              o.instrument === instrument &&
              o.side !== side &&
              dec(o.qty).gt(o.filledQty),
          )
        ) {
          blocked.add('opposite')
          return []
        }
        const held = dec(leaf?.qty ?? '0')
        const reserved = dec(leaf?.reserved ?? '0')
        const available = sellBalance(D.min(held, dec(leaf?.avail ?? '0')), reserved)
        const pending = dec(leaf?.inflight ?? '0')
        if (
          side === 'sell' &&
          spec.kind === 'stock' &&
          !book.sellable?.({ accountId: account.id, instrument, qty: held.toFixed() })
        ) {
          blocked.add('settlement')
          return []
        }
        const price = quote(account, spec, trade, rules.feeBp)
        const remaining = sellBalance(held, reserved)
        const cap = side === 'buy' ? affordable(requested, step, min, cash, price) : D.min(wanted, available)
        if (cap.isZero()) {
          blocked.add(side === 'buy' ? 'cash' : 'settlement')
          return []
        }
        const quantity = (q: Dec) =>
          side === 'sell' && spec.kind === 'spot' && q.eq(remaining)
            ? q
            : floorLot(q, step, min, side === 'sell' && spec.kind === 'stock' ? remaining : undefined)
        return [{ wallet, cash, held, reserved, pending, available, price, quantity, cap, wanted, qty: ZERO }]
      })
      for (const c of candidates) {
        c.qty = c.quantity(D.min(left, c.cap, c.wanted))
        left = left.minus(c.qty)
      }
      if (side === 'buy')
        for (const c of candidates.slice().sort((a, b) => b.cap.comparedTo(a.cap) ?? 0)) {
          if (!left.gt(0)) break
          const next = c.quantity(D.min(c.cap, c.qty.plus(left)))
          left = left.minus(next.minus(c.qty))
          c.qty = next
        }
      for (const { wallet, cash, held, reserved, pending, available, price, qty } of candidates) {
        if (!qty.gt(0)) continue
        const fill = price(qty)
        if (fill.need.gt(cash)) {
          blocked.add('cash')
          left = left.plus(qty)
          continue
        }
        wallet.cash = cash.plus(fill.change)
        wallet.fee = wallet.fee.plus(fill.fee)
        wallet.slip = wallet.slip.plus(fill.slip)
        if (side === 'buy') wallet.bought = wallet.bought.plus(fill.value)
        else wallet.sold = wallet.sold.plus(fill.value)
        orders.push({
          ...fill,
          accountId: wallet.account.id,
          name: wallet.account.name,
          instrument,
          side,
          before: cash,
          after: wallet.cash,
          held,
          reserved,
          available,
          pending,
        })
        entry.filled = entry.filled.plus(side === 'buy' ? qty : qty.negated())
      }
      if (left.gt(0)) {
        for (const reason of blocked) issues.add(reason)
        issues.add(left.lt(min) ? 'quantity' : side === 'buy' ? 'cash' : 'settlement')
      }
      entry.weight = dec(row.projected)
        .plus(entry.filled)
        .times(trade.price)
        .times(spec.contractSize)
        .div(base)
        .toNumber()
    }
  const weights = entries.map((item) => item.weight)
  const goal = assets.map((a) => a.goal)
  const risk = portfolioRisk(cov, weights, goal)
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const cost = accounts.reduce((s, a) => s.plus(a.fee).plus(a.slip), ZERO)
  const turnover = sum(weights.map((w, i) => Math.abs(w - assets[i].current)))
  // 目标现金的分母是台账约定的持仓市值；各户已实际扣费，核对可用款时不能重复扣费。
  const reserve = D.max(
    ZERO,
    dec('1').minus(target.items.reduce((n, item) => n.plus(item.value), ZERO).div(100)),
  ).times(base)
  const remaining = accounts.some((a) => a.cash === null) ? null : accounts.reduce((n, a) => n.plus(a.cash!), ZERO)
  const slack = 1e-9
  const failures = {
    funding: remaining === null,
    quantity: entries.some((e) => e.issues.size > 0),
    limit: weights.some((w) => w > rules.limit + slack || w < 0),
    locked: assets.some((a, i) => a.locked && Math.abs(a.goal - weights[i]) > slack),
    turnover: turnover > rules.turnover + slack,
    tracking: risk.tracking > (rules.maxTracking ?? Infinity) + slack,
    reserve: remaining !== null && remaining.lt(reserve),
  }
  return { accounts, entries, orders, weights, risk, turnover, cost, failures, remaining, reserve }
}

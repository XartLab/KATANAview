// SPDX-License-Identifier: AGPL-3.0-only
import { dec, floorLot, ZERO, paperRatesFor, paperFeeTotal } from '@katanaview/ledger'
import { buildRebalance, type Rebalance, type RebalanceInput, type RebalanceRow } from '../../ledger-tables/rebalance'
import { portfolioRisk, type Asset, type Constraints } from './portfolio-optimizer'

const eps = 1e-9

// 只把相邻申报量交给再平衡台。可卖、已挂卖单、涨跌停和多账户分配继续用同一套规则。
export function lotChoices(input: RebalanceInput, original: Rebalance, weights: number[], limit: number) {
  const { target, rules, book } = input
  const rows = new Map(original.rows.map((row) => [row.instrument, row]))
  const base = dec(original.summary.base!)
  const quantities = target.items.map(({ instrument, locked }, i) => {
    const row = rows.get(instrument)!
    const current = dec(row.projected)
    const lot = rules.lot(instrument)
    if (!lot || !dec(lot.step).gt(0)) return [row.projected]
    const step = dec(lot.step),
      min = dec(lot.min ?? lot.step)
    const unit = dec(row.price!).times(book.specs.get(instrument)!.contractSize)
    if (!unit.gt(0)) return [row.projected]
    const around = (w: number) => {
      const want = base.times(String(w)).div(unit)
      const delta = want.minus(current)
      const lower = floorLot(delta.abs(), step, min)
      const upper = lower.isZero() ? min : lower.plus(step)
      return [want, lower, upper]
        .map((v, k) => (k === 0 ? v : delta.lt(0) ? current.minus(v) : current.plus(v)))
        .map((q) => (q.gt(0) ? q.toFixed() : '0'))
    }
    const candidates = locked ? around(row.targetWeight!) : [...around(weights[i]), ...around(row.targetWeight!)]
    if (!locked && row.projectedWeight! > limit) candidates.push(...around(limit))
    return [...new Set([row.projected, ...candidates])]
  })
  const groups = target.items.map(() => new Map<number, RebalanceRow>())
  for (let k = 0; k < Math.max(...quantities.map((q) => q.length)); k++) {
    const items = target.items.map((item, i) => ({ ...item, value: quantities[i][k] ?? quantities[i][0] }))
    const trial = buildRebalance({ ...input, target: { ...target, mode: 'qty', items } })
    const byId = new Map(trial.rows.map((r) => [r.instrument, r]))
    items.forEach((item, i) => {
      const row = byId.get(item.instrument)!
      const w = row.afterWeight
      if (w === null || !Number.isFinite(w) || w < 0 || w > limit + eps || row.trade?.limit) return
      if (item.locked && Math.abs(w - rows.get(item.instrument)!.targetWeight!) > eps) return
      if (row.trade) {
        const allocated = row.trade.allocations.reduce((v, a) => v.plus(a.qty), ZERO)
        if (!allocated.eq(row.trade.qty)) return
      }
      // 保留实际可分配的数量；候选小数尾差不会改变最终的申报量。
      const existing = groups[i].get(w)
      if (!existing || dec(row.delta!).abs().lt(dec(existing.delta!).abs())) groups[i].set(w, row)
    })
  }
  return groups
}

// 一笔交易可拆到不同账户，最低佣金逐账户计。费率缺失时由界面明确切回假设成本。
export function lotFees(
  input: RebalanceInput,
  groups: ReturnType<typeof lotChoices>,
  base: string,
  role: 'maker' | 'taker',
) {
  const accounts = new Map(input.book.accounts.map((a) => [a.id, a]))
  const fees: Map<number, number>[] = []
  let any = false
  for (const group of groups) {
    const amounts = new Map<number, number>()
    for (const [weight, row] of group) {
      const trade = row.trade
      if (!trade) {
        amounts.set(weight, 0)
        continue
      }
      any = true
      if (trade.fee?.currency === input.target.currency) {
        amounts.set(weight, dec(trade.fee.amount).div(base).toNumber())
        continue
      }
      const spec = input.book.specs.get(row.instrument)
      if (!spec) return null
      let cost = ZERO
      for (const part of trade.allocations) {
        const account = accounts.get(part.accountId)
        if (!account?.paper || account.currency !== input.target.currency) return null
        const terms = paperRatesFor(account.paper, spec.kind, role)
        cost = cost.plus(paperFeeTotal(terms, trade.side, dec(part.qty).times(trade.price).times(spec.contractSize)))
      }
      amounts.set(weight, cost.div(base).toNumber())
    }
    fees.push(amounts)
  }
  return any ? fees : null
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const dot = (a: number[], b: number[]) => a.reduce((t, v, i) => t + v * b[i], 0)

// 连续解附近先换一个品种，再成对交换。交易单位不等时多留现金，绝不透支或放宽跟踪误差。
export function fitLots(
  choices: number[][],
  assets: Asset[],
  proposal: number[],
  cov: number[][],
  rules: Constraints,
  fees?: Map<number, number>[] | null,
) {
  if (
    !choices.length ||
    choices.length !== assets.length ||
    proposal.length !== choices.length ||
    choices.some((g) => !g.length)
  )
    return null
  const goal = assets.map((a) => a.goal)
  const budget = sum(goal)
  const weights = choices.map((g, i) =>
    g.reduce((a, b) => (Math.abs(b - proposal[i]) < Math.abs(a - proposal[i]) ? b : a)),
  )
  const turnover = (i: number, w: number) => Math.abs(w - assets[i].current)
  const fee = (i: number, w: number) => (fees ? fees[i].get(w)! : (turnover(i, w) * rules.feeBp) / 10000)
  const costOf = (values: number[]) => sum(values.map((w, i) => fee(i, w)))
  const excess = (x: number) => (x > eps ? x : 0)
  const better = (a: number[], b: number[]) => {
    for (let k = 0; k < a.length; k++) {
      if (a[k] < b[k] - 1e-14) return true
      if (a[k] > b[k] + 1e-14) return false
    }
    return false
  }
  for (;;) {
    const active = weights.map((w, i) => w - goal[i])
    const marginal = cov.map((r) => dot(r, weights))
    const relative = cov.map((r) => dot(r, active))
    const variance = dot(weights, marginal),
      tracking = dot(active, relative)
    const used = sum(weights),
      traded = sum(weights.map((w, i) => turnover(i, w)))
    const cost = costOf(weights)
    const score = (i: number, a: number, j: number, b: number) => {
      const x = a - weights[i],
        y = b - weights[j]
      const change = traded + turnover(i, a) - turnover(i, weights[i]) + turnover(j, b) - turnover(j, weights[j])
      const totalCost = cost + fee(i, a) - fee(i, weights[i]) + fee(j, b) - fee(j, weights[j])
      const idle = budget - used - x - y - totalCost
      const quad = x * x * cov[i][i] + y * y * cov[j][j] + 2 * x * y * cov[i][j]
      const vol = Math.max(0, variance + 2 * (x * marginal[i] + y * marginal[j]) + quad)
      const te = Math.max(0, tracking + 2 * (x * relative[i] + y * relative[j]) + quad)
      return [
        excess(-idle) + excess(change - rules.turnover) + excess(Math.sqrt(te) - (rules.maxTracking ?? Infinity)),
        Math.max(0, idle) ** 2 + 10 * (rules.risk * vol + (1 - rules.risk) * te) + totalCost,
        change,
      ]
    }
    let best = score(0, weights[0], 0, weights[0])
    let move: number[] | undefined
    for (let i = 0; i < choices.length; i++)
      for (const a of choices[i]) {
        if (a === weights[i]) continue
        for (let j = i; j < choices.length; j++)
          for (const b of j === i ? [weights[i]] : choices[j]) {
            if (j !== i && b === weights[j]) continue
            const s = score(i, a, j, b)
            if (better(s, best)) {
              best = s
              move = [i, a, j, b]
            }
          }
      }
    if (!move) break
    const [i, a, j, b] = move
    weights[j] = b
    weights[i] = a
  }
  const traded = sum(weights.map((w, i) => turnover(i, w)))
  const after = portfolioRisk(cov, weights, goal)
  const cost = costOf(weights)
  const cash = 1 - sum(weights) - cost
  if (
    !Number.isFinite(after.tracking + traded + cash) ||
    cash < 1 - budget - eps ||
    traded > rules.turnover + eps ||
    after.tracking > (rules.maxTracking ?? Infinity) + eps ||
    weights.some((w, i) => w < 0 || w > rules.limit + eps || (assets[i].locked && Math.abs(w - goal[i]) > eps))
  )
    return null
  return { weights, traded, cash, cost, after }
}

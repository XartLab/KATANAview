// SPDX-License-Identifier: AGPL-3.0-only
import { replayAllocation, trainPortfolio } from './portfolio-replay'
import type { Asset, Constraints } from './portfolio-optimizer'

export type ReplayInputs = {
  target: { id: string; updatedAt: number }
  symbols: string[]
  assets: Asset[]
  periods: { start: number; end: number }[]
  series: number[][]
  rules: Constraints
  adjusted: boolean
  currency: string
  capital: number
  capacity?: NonNullable<Parameters<typeof replayAllocation>[5]>
}

type Run = NonNullable<ReturnType<typeof replayAllocation>>

// 版本只标记策略与训练数据。样本外行情、流动性和本金属于运行条件，不能影响版本或拟合。
export function freezeAllocation(input: ReplayInputs) {
  const { target, symbols, assets, periods, series, rules, adjusted, capital, currency, capacity } =
    structuredClone(input)
  const fit = trainPortfolio(assets, series, periods, rules)
  if (fit.issue || symbols.length !== assets.length || !fit.periods.length) return null
  const start = periods[0].start
  const cutoff = periods[fit.cut - 1].end
  if (periods.some((p, i) => !(p.start < p.end) || (i > 0 && p.start < periods[i - 1].end))) return null
  const initial = assets.map((a) => a.goal)
  const definition = JSON.stringify({
    target,
    symbols,
    initial,
    locked: assets.map((a) => a.locked),
    rules,
    adjusted,
    currency,
    training: periods.slice(0, fit.cut),
    samples: series.map((r) => r.slice(0, fit.cut)),
  })
  let tag = 0
  for (let i = 0; i < definition.length; i++) tag = (Math.imul(tag, 31) + definition.charCodeAt(i)) >>> 0
  const version = 'allocation-v1/' + target.id + '@' + target.updatedAt + '/' + tag.toString(16)
  const run = (amount: number) => replayAllocation(initial, fit.weights, fit.returns, amount, rules.feeBp, capacity)
  const baseline = run(capital)
  if (!baseline) return null
  return {
    version,
    start,
    cutoff,
    initial,
    weights: fit.weights,
    periods: fit.periods,
    symbols,
    adjusted,
    rules,
    currency,
    capacity,
    capital,
    baseline,
    run,
  }
}
export type AllocationSnapshot = NonNullable<ReturnType<typeof freezeAllocation>>

// 同一收盘日的各次撮合共享先前决策和成交比例。按估值、先卖后买、结账顺序逐笔记账。
export function replayEvents(run: Run, initial: number[]) {
  const events: {
    day: number
    kind: 'mark' | 'sell' | 'buy' | 'close'
    asset: number | null
    trade: number
    commission: number
    impact: number
    market: number
    cash: number
    nav: number
  }[] = []
  let market = run.path[0].opening * initial.reduce((s, v) => s + v, 0)
  let cash = run.path[0].opening - market
  for (const [day, point] of run.path.entries()) {
    const record = (
      kind: (typeof events)[number]['kind'],
      asset: number | null,
      trade = 0,
      commission = 0,
      impact = 0,
    ) => {
      events.push({ day, kind, asset, trade, commission, impact, market, cash, nav: market + cash })
    }
    for (const leg of point.legs) market += leg.net + leg.cost
    record('mark', null)
    for (const side of ['sell', 'buy'] as const) {
      for (const [i, leg] of point.legs.entries()) {
        if (side === 'sell' ? leg.trade >= 0 : leg.trade <= 0) continue
        market += leg.trade
        cash -= leg.trade + leg.cost
        record(side, i, leg.trade, leg.commission, leg.impact)
      }
    }
    const tolerance = Math.max(1, point.closing) * 1e-9
    if (
      Math.abs(market + cash - point.closing) > tolerance ||
      Math.abs(cash - point.cash) > tolerance ||
      cash < -tolerance
    )
      return null
    record('close', null)
  }
  return events
}

export function capacityProfile(snapshot: AllocationSnapshot) {
  if (!snapshot.capacity) return null
  const { capital, run, symbols } = snapshot
  const rows = []
  for (const scale of [1, 2, 5, 10, 20, 50, 100]) {
    const amount = capital * scale
    const result = scale === 1 ? snapshot.baseline : run(amount)
    if (!result) return null
    const gaps = symbols.map((_, i) => result.path.reduce((sum, p) => sum + p.legs[i].volumeGap, 0))
    const largest = Math.max(...gaps)
    const instrument = largest > amount * 1e-12 ? symbols[gaps.indexOf(largest)] : null
    const nav = result.path[result.path.length - 1].closing
    const gross = result.path.reduce((sum, p) => sum + p.legs.reduce((n, l) => n + l.net + l.cost, 0), 0)
    rows.push({
      scale,
      amount,
      nav,
      gross,
      net: nav - amount,
      commission: result.commission,
      impact: result.impact,
      instrument,
      largest,
      gaps,
      result,
    })
  }
  const crossings: { left: number; right: number; estimate: number }[] = []
  // 仅在相邻档位异号时局部二分，不假设收益随本金单调，也不外推未观测区间。
  for (const [i, row] of rows.entries()) {
    if (row.net === 0) crossings.push({ left: row.amount, right: row.amount, estimate: row.amount })
    const prev = rows[i - 1]
    if (!prev || Math.sign(prev.net) * Math.sign(row.net) !== -1) continue
    let left = prev.amount,
      right = row.amount
    for (let j = 0; j < 42 && right - left > 0.005; j++) {
      const mid = (left + right) / 2
      const value = run(mid)
      if (!value) return null
      if (Math.sign(value.change) === Math.sign(prev.net)) left = mid
      else right = mid
    }
    crossings.push({ left: prev.amount, right: row.amount, estimate: (left + right) / 2 })
  }
  const peak = rows.reduce((best, r) => (r.net > best.net ? r : best))
  return { rows, crossings, peak }
}

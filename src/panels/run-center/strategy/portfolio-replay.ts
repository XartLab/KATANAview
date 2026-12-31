// SPDX-License-Identifier: AGPL-3.0-only
import { factorAt, type AdjustFactor } from '@katanaview/market/adjust'
import { MIN_RETURNS, solveWeights, type Asset, type Constraints } from './portfolio-optimizer'

type Period = { start: number; end: number }
type Close = { settleAt: number; close: string; volume?: number; open?: number }

// 仅用同源 cn.adjustFactors 的累计后复权因子修正收益。日量与成交金额仍用原始收盘。
// 只取收盘两端各自已经生效的因子，未来生效的送转不能改变训练段。
export function adjustedSeries(
  periods: Period[],
  series: number[][],
  prices: readonly (readonly Close[])[],
  factors: readonly (readonly AdjustFactor[])[],
) {
  if (series.length !== prices.length || series.length !== factors.length) return null
  const adjusted: number[][] = []
  for (const [index, values] of series.entries()) {
    const table = factors[index].slice().sort((a, b) => a.time - b.time)
    if (
      table.some(
        (f, i) =>
          !Number.isSafeInteger(f.time) || !Number.isFinite(f.factor) || f.factor <= 0 || table[i - 1]?.time === f.time,
      )
    )
      return null
    if (values.length !== periods.length) return null
    if (!table.length) {
      adjusted.push(values)
      continue
    }
    const lookup = new Map<number, number>()
    for (const bar of prices[index]) {
      if (
        bar.open === undefined ||
        !Number.isSafeInteger(bar.open) ||
        bar.open > bar.settleAt ||
        lookup.has(bar.settleAt)
      )
        return null
      lookup.set(bar.settleAt, factorAt(table, bar.open))
    }
    const line = periods.map(({ start, end }, k) => {
      const before = lookup.get(start),
        after = lookup.get(end)
      if (before === undefined || after === undefined) return NaN
      return before === after ? values[k] : ((1 + values[k]) * after) / before - 1
    })
    if (line.some((v) => !Number.isFinite(v) || v <= -1)) return null
    adjusted.push(line)
  }
  return adjusted
}

// 仅适用于成交量按标的数量计的日线。收盘价 × 成交量是容量的估算，不能写成交易所成交额。
export function dayLiquidity(periods: Period[], prices: readonly (readonly Close[])[]) {
  const table = prices.map((rows) => {
    const values = new Map<number, number | null>()
    for (const row of rows) {
      const amount = Number(row.close) * Number(row.volume)
      values.set(
        row.settleAt,
        values.has(row.settleAt) || !Number.isFinite(amount) || !(Number(row.close) > 0) || amount < 0 ? null : amount,
      )
    }
    return values
  })
  const flow = periods.map((p) => table.map((m) => m.get(p.end) ?? null))
  if (flow.some((row) => row.includes(null))) return null
  return flow as number[][]
}

// 初始头寸按输入的目标配置，禁止把今天的持仓或样本外收益代回拟合。切分沿用 ADR 0065。
export function trainPortfolio(assets: Asset[], series: number[][], periods: Period[], rules: Constraints) {
  const cut = Math.floor(periods.length * 0.7)
  if (cut < MIN_RETURNS || series.some((r) => r.length !== periods.length)) return { issue: 'history' } as const
  if (periods.some((p, i) => i >= cut && p.start !== periods[i - 1].end)) return { issue: 'gap' } as const
  const fit = solveWeights(
    assets.map((a) => ({ ...a, current: a.goal })),
    series.map((values) => values.slice(0, cut)),
    rules,
  )
  if (fit.issue) return { issue: fit.issue } as const
  return {
    issue: null,
    cut,
    weights: fit.weights,
    returns: series.map((values) => values.slice(cut)),
    periods: periods.slice(cut),
  } as const
}

const total = (values: number[]) => values.reduce((a, b) => a + b, 0)

type Leg = {
  request: number
  trade: number
  volumeGap: number
  cashGap: number
  cost: number
  commission: number
  impact: number
  participation: number | null
  net: number
  weight: number
}
type Day = { opening: number; closing: number; cash: number; legs: Leg[] }
// 所有买单按同一比例 r 缩量，实际参与率也变成原来的 r 倍，平方根冲击金额随 r 的 3/2 次幂变化。
function buyRatio(cash: number, required: number, impact: number) {
  if (required + impact <= cash) return 1
  if (!(cash > 0)) return 0
  if (!impact) return cash / required
  let low = 0,
    high = Math.min(1, cash / required)
  for (let k = 0; k < 54; k++) {
    const r = (low + high) / 2
    if (r * (required + impact * Math.sqrt(r)) <= cash) low = r
    else high = r
  }
  return low
}

// 上个收盘确定买卖数量，下个收盘按当日可参与量限制成交，先卖后买。成交前的涨跌归旧头寸。
export function replayAllocation(
  initial: number[],
  weights: number[],
  returns: number[][],
  capital: number,
  feeBp: number,
  capacity?: { flow: number[][]; participation: number; impactBp?: number; liquidityPct?: number },
) {
  const days = returns[0]?.length
  const impactBp = capacity?.impactBp ?? 0
  const liquidityPct = capacity?.liquidityPct ?? 100
  if (
    !days ||
    !initial.length ||
    returns.length !== initial.length ||
    weights.length !== initial.length ||
    !Number.isFinite(capital) ||
    capital <= 0 ||
    !Number.isFinite(feeBp) ||
    feeBp < 0 ||
    !(impactBp >= 0 && impactBp + feeBp < 10000) ||
    !(liquidityPct >= 0 && liquidityPct <= 100) ||
    [...initial, ...weights].some((v) => !Number.isFinite(v) || v < 0) ||
    total(initial) > 1 + 1e-9 ||
    total(weights) > 1 + 1e-9 ||
    returns.some((line) => line.length !== days || line.some((r) => !Number.isFinite(r) || r <= -1)) ||
    (capacity &&
      (!(capacity.participation > 0 && capacity.participation <= 100) ||
        capacity.flow.length !== days ||
        capacity.flow.some((line) => line.length !== initial.length || line.some((v) => !Number.isFinite(v) || v < 0))))
  )
    return null
  const fee = feeBp / 10000
  const path: Day[] = []
  let holdings = initial.map((w) => capital * w)
  let cash = Math.max(0, capital - total(holdings))
  let nav = capital,
    peak = capital,
    drawdown = 0,
    commission = 0,
    impact = 0,
    traded = 0,
    wanted = 0,
    constrained = 0
  for (let k = 0; k < days; k++) {
    const desired = weights.map((w, i) => (nav * w - holdings[i]) * (1 + returns[i][k]))
    const flow = capacity?.flow[k].map((v) => v * (liquidityPct / 100))
    const trades = desired.map((delta, i) => {
      const max = capacity && flow ? (flow[i] * capacity.participation) / 100 : Infinity
      return Math.sign(delta) * Math.min(Math.abs(delta), max)
    })
    const sales = total(trades.map((v) => Math.max(-v, 0)))
    const buys = total(trades.map((v) => Math.max(v, 0)))
    const fullImpact = trades.map((v, i) =>
      flow?.[i] ? Math.abs(v) * (impactBp / 10000) * Math.sqrt(Math.abs(v) / flow[i]) : 0,
    )
    const sellImpact = total(fullImpact.map((v, i) => (trades[i] < 0 ? v : 0)))
    const buyImpact = total(fullImpact.map((v, i) => (trades[i] > 0 ? v : 0)))
    cash += sales * (1 - fee) - sellImpact
    const ratio = buys > 0 ? buyRatio(cash, buys * (1 + fee), buyImpact) : 1
    const volume = sales + buys * ratio
    const scaled = ratio * Math.sqrt(ratio)
    cash = Math.max(0, cash - buys * ratio * (1 + fee) - buyImpact * scaled)
    const legs = holdings.map((value, i) => {
      const trade = trades[i] > 0 ? trades[i] * ratio : trades[i]
      const baseFee = Math.abs(trade) * fee
      const pressure = trades[i] > 0 ? fullImpact[i] * scaled : fullImpact[i]
      return {
        request: desired[i],
        trade,
        cost: baseFee + pressure,
        commission: baseFee,
        impact: pressure,
        participation: flow?.[i] ? Math.abs(trade) / flow[i] : null,
        net: value * returns[i][k] - baseFee - pressure,
        volumeGap: Math.max(0, Math.abs(desired[i]) - Math.abs(trades[i])),
        cashGap: Math.max(0, trades[i] - trade),
        weight: value / nav,
      }
    })
    holdings = holdings.map((h, i) => Math.max(0, h * (1 + returns[i][k]) + legs[i].trade))
    commission += volume * fee
    impact += sellImpact + buyImpact * scaled
    traded += volume
    const request = total(desired.map(Math.abs))
    wanted += request
    if (volume + capital * 1e-12 < request) constrained++
    const opening = nav
    nav = cash + total(holdings)
    if (!(nav > 0)) return null
    path.push({ opening, closing: nav, cash, legs })
    peak = Math.max(peak, nav)
    drawdown = Math.max(drawdown, 1 - nav / peak)
  }
  const cost = commission + impact
  if (!Number.isFinite(nav + cost + traded + wanted)) return null
  return {
    path,
    change: nav / capital - 1,
    drawdown,
    cost,
    commission,
    impact,
    traded,
    constrained,
    covered: wanted > capital * 1e-12 ? traded / wanted : null,
  }
}

// 成比例费用下，不限日量的订单与起始资金成正比。首次触及参与率的位置由最紧的那笔历史需求决定，
// 不是可承诺的容量；过线后的实际收益仍须逐日重放。
export function capacityEdge(unlimited: Day[], flow: number[][], participation: number, liquidityPct = 100) {
  if (!(liquidityPct >= 0 && liquidityPct <= 100)) return null
  if (!unlimited.length || unlimited.length !== flow.length || !(participation > 0 && participation <= 100)) return null
  let edge: { capital: number; day: number; asset: number; permitted: number } | null = null
  const start = unlimited[0].opening
  for (const [day, entry] of unlimited.entries()) {
    if (entry.legs.length !== flow[day].length) return null
    for (const [asset, leg] of entry.legs.entries()) {
      const permitted = ((flow[day][asset] * participation) / 100) * (liquidityPct / 100)
      if (!Number.isFinite(permitted) || permitted < 0) return null
      if (Math.abs(leg.request) <= start * 1e-12) continue
      const capital = (permitted / Math.abs(leg.request)) * start
      if (Number.isFinite(capital) && (!edge || capital < edge.capital)) edge = { capital, day, asset, permitted }
    }
  }
  return edge
}

// 各品种净盈亏 / 当天期初资金相加等于组合日收益；日波动、跟踪误差均按实际变动持仓分摊。
function decompose(daily: number[][]) {
  const changes = daily.map(total)
  const average = total(changes) / changes.length
  const centered = changes.map((v) => v - average)
  const risk = changes.length > 1 ? Math.sqrt(total(centered.map((v) => v * v)) / (changes.length - 1)) : null
  const shares = daily[0].map((_, i) =>
    risk && risk > 1e-14
      ? total(daily.map((parts, k) => parts[i] * centered[k])) / ((changes.length - 1) * risk)
      : null,
  )
  return { risk, shares, changes }
}

export function replayAttribution(path: Day[], benchmark: Day[]) {
  if (!path.length || path.length !== benchmark.length) return null
  const n = path[0].legs.length
  if (!n || [...path, ...benchmark].some((d) => d.legs.length !== n || !(d.opening > 0))) return null
  const contributions = path.map((day) => day.legs.map((leg) => leg.net / day.opening))
  const realized = decompose(contributions)
  const active = decompose(
    contributions.map((parts, k) => parts.map((value, i) => value - benchmark[k].legs[i].net / benchmark[k].opening)),
  )
  const tail = realized.changes
    .map((value, day) => ({ value, day }))
    .sort((a, b) => a.value - b.value)
    .slice(0, Math.ceil(path.length * 0.05))
  const parts = path[0].legs.map((_, i) => {
    const legs = path.map((d) => d.legs[i])
    return {
      risk: realized.shares[i],
      active: active.shares[i],
      loss: -total(tail.map(({ day }) => contributions[day][i])) / tail.length,
      volumeGap: total(legs.map((l) => l.volumeGap)),
      cashGap: total(legs.map((l) => l.cashGap)),
      cost: total(legs.map((l) => l.cost)),
      commission: total(legs.map((l) => l.commission)),
      impact: total(legs.map((l) => l.impact)),
      net: total(legs.map((l) => l.net)),
      blockedDays: legs.filter((l, k) => l.cashGap + l.volumeGap > path[k].opening * 1e-12).length,
    }
  })
  return { volatility: realized.risk, tracking: active.risk, loss: total(parts.map((p) => p.loss)), tail, parts }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { MIN_RETURNS, solveWeights, type Asset, type Constraints } from './portfolio-optimizer'

type Period = { start: number; end: number }
type Close = { settleAt: number; close: string; volume?: number }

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

// 上个收盘确定买卖数量，下个收盘按当日可参与量限制成交，先卖后买。成交前的涨跌归旧头寸。
export function replayAllocation(
  initial: number[],
  weights: number[],
  returns: number[][],
  capital: number,
  feeBp: number,
  capacity?: { flow: number[][]; participation: number },
) {
  const days = returns[0]?.length
  if (
    !days ||
    !initial.length ||
    returns.length !== initial.length ||
    weights.length !== initial.length ||
    !Number.isFinite(capital) ||
    capital <= 0 ||
    !Number.isFinite(feeBp) ||
    feeBp < 0 ||
    feeBp >= 10000 ||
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
  let holdings = initial.map((w) => capital * w)
  let cash = Math.max(0, capital - total(holdings))
  let nav = capital,
    peak = capital,
    drawdown = 0,
    cost = 0,
    traded = 0,
    wanted = 0,
    constrained = 0
  for (let k = 0; k < days; k++) {
    const desired = weights.map((w, i) => (nav * w - holdings[i]) * (1 + returns[i][k]))
    const trades = desired.map((delta, i) => {
      const max = capacity ? (capacity.flow[k][i] * capacity.participation) / 100 : Infinity
      return Math.sign(delta) * Math.min(Math.abs(delta), max)
    })
    const sales = total(trades.map((v) => Math.max(-v, 0)))
    const buys = total(trades.map((v) => Math.max(v, 0)))
    cash += sales * (1 - fee)
    const ratio = buys > 0 ? Math.min(1, cash / (buys * (1 + fee))) : 1
    const volume = sales + buys * ratio
    cash = Math.max(0, cash - buys * ratio * (1 + fee))
    holdings = holdings.map((h, i) => Math.max(0, h * (1 + returns[i][k]) + trades[i] * (trades[i] > 0 ? ratio : 1)))
    cost += volume * fee
    traded += volume
    const request = total(desired.map(Math.abs))
    wanted += request
    if (volume + capital * 1e-12 < request) constrained++
    nav = cash + total(holdings)
    peak = Math.max(peak, nav)
    drawdown = Math.max(drawdown, 1 - nav / peak)
  }
  if (!Number.isFinite(nav + cost + traded + wanted)) return null
  return {
    change: nav / capital - 1,
    drawdown,
    cost,
    traded,
    constrained,
    covered: wanted > capital * 1e-12 ? traded / wanted : null,
  }
}

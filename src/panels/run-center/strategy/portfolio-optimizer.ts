// SPDX-License-Identifier: AGPL-3.0-only
type Close = { settleAt: number; close: string }
export const MIN_RETURNS = 20

// 比较同一对已经结算的收盘时点。停牌、跨市场收盘时间不一致时不补零、不把两日变动当作单日。
export function alignedReturns(series: readonly (readonly Close[])[], now: number) {
  const changes = series.map((bars) => {
    const prices = new Map<number, number>()
    for (const { settleAt, close } of bars)
      if (settleAt <= now) prices.set(settleAt, prices.has(settleAt) ? NaN : Number(close))
    const sorted = [...prices].sort(([a], [b]) => a - b)
    const values = new Map<string, number>()
    for (let i = 1; i < sorted.length; i++) {
      const [start, before] = sorted[i - 1],
        [end, after] = sorted[i]
      if (before > 0 && after > 0 && Number.isFinite(before) && Number.isFinite(after))
        values.set(start + '/' + end, after / before - 1)
    }
    return values
  })
  const keys = [...(changes[0]?.keys() ?? [])].filter((k) => changes.every((r) => r.has(k)))
  const periods = keys.map((key) => {
    const [start, end] = key.split('/').map(Number)
    return { start, end }
  })
  return { periods, series: changes.map((r) => keys.map((k) => r.get(k)!)) }
}

export function commonReturns(series: readonly (readonly Close[])[], now: number) {
  return alignedReturns(series, now).series
}

const sum = (a: number[]) => a.reduce((n, x) => n + x, 0)
const dot = (a: number[], b: number[]) => a.reduce((n, x, i) => n + x * b[i], 0)
const difference = (a: number[], b: number[]) => a.map((x, i) => x - b[i])
const totalChange = (a: number[], b: number[]) => sum(difference(a, b).map(Math.abs))
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi))
const eps = 1e-9

export function covariance(returns: number[][]) {
  const n = returns[0].length
  const centered = returns.map((series) => {
    const mean = sum(series) / n
    return series.map((v) => v - mean)
  })
  return centered.map((a) => centered.map((b) => dot(a, b) / (n - 1)))
}

export function portfolioRisk(cov: number[][], weights: number[], benchmark: number[]) {
  const marginal = cov.map((r) => dot(r, weights))
  const variance = dot(marginal, weights)
  const active = difference(weights, benchmark)
  return {
    volatility: Math.sqrt(Math.max(0, variance)),
    tracking: Math.sqrt(
      Math.max(
        0,
        dot(
          active,
          cov.map((r) => dot(r, active)),
        ),
      ),
    ),
    shares: weights.map((w, i) => (variance > 0 ? (w * marginal[i]) / variance : null)),
  }
}

// 以可观测收益序列做含截距的回归。剩余方差含未建模的共同风险，不能都记成个股风险。
export function factorRisk(
  series: number[][],
  cov: number[][],
  weights: number[],
  proxy: number[],
  second?: number[],
  goal = proxy,
) {
  const against = cov.map((row) => dot(row, proxy))
  const marginal = cov.map((row) => dot(row, weights))
  const benchmark = dot(proxy, against)
  const total = Math.max(0, dot(weights, marginal))
  const extra = second && cov.map((row) => dot(row, second))
  const other = second && extra ? dot(second, extra) : 0
  const cross = extra ? dot(proxy, extra) : 0
  const det = benchmark * other - cross * cross
  const singular = !!second && !(det > Number.EPSILON * benchmark * other * 16)
  const exposure = (a: number, b: number) => {
    if (!(benchmark > 0) || singular) return { beta: null, beta2: null }
    return second
      ? { beta: (a * other - b * cross) / det, beta2: (b * benchmark - a * cross) / det }
      : { beta: a / benchmark, beta2: null }
  }
  const left = dot(weights, against)
  const right = extra ? dot(weights, extra) : 0
  const { beta, beta2 } = exposure(left, right)
  const common = beta === null ? null : clamp(beta * left + (beta2 ?? 0) * right, 0, total)
  const active = difference(weights, goal)
  const activeCov = cov.map((r) => dot(active, r))
  const tracking = Math.sqrt(Math.max(0, dot(active, activeCov)))
  const risk = Math.sqrt(total)
  const dates = series[0].map((_, k) => ({ k, change: weights.reduce((n, w, i) => n + w * series[i][k], 0) }))
  const worst = dates.sort((a, b) => a.change - b.change).slice(0, Math.ceil(dates.length * 0.05))
  const parts = weights.map((w, i) => {
    // Euler 分解按该持仓与组合中每个因子分量的协方差计算，保留对冲的负贡献。
    const contribution = risk > 0 ? (w * marginal[i]) / risk : null
    const first = risk > 0 && beta !== null ? (w * beta * against[i]) / risk : null
    const other = risk > 0 && beta2 !== null && extra ? (w * beta2 * extra[i]) / risk : null
    return {
      ...exposure(against[i], extra?.[i] ?? 0),
      active: tracking > 0 ? (active[i] * activeCov[i]) / tracking : null,
      marginal: risk > 0 ? marginal[i] / risk : null,
      contribution,
      first,
      other,
      remainder: contribution === null || first === null ? null : contribution - first - (other ?? 0),
      loss: (-w * sum(worst.map((r) => series[i][r.k]))) / worst.length,
    }
  })
  return {
    beta,
    beta2,
    singular,
    tracking,
    factorShares: [
      beta === null || total === 0 ? null : (beta * left) / total,
      beta2 === null || total === 0 ? null : (beta2 * right) / total,
    ],
    parts,
    risk,
    explained: common !== null && total > 0 ? common / total : null,
    residual: common === null ? null : Math.sqrt(total - common),
    count: worst.length,
    loss: sum(parts.map((x) => x.loss)),
  }
}

export type Asset = { current: number; goal: number; locked: boolean }
export type Constraints = { limit: number; turnover: number; risk: number; feeBp: number; maxTracking?: number }

// 先用现金比例约束总权重。若买卖绝对值之和触及上限，总买入与总卖出都已确定，可分别求阈值。
function project(x: number[], current: number[], total: number, limit: number, turnover: number, penalty: number) {
  const shift = (values: number[], lo: number[], hi: number[], wanted: number, fee = 0) => {
    let left = Infinity,
      right = -Infinity
    for (let i = 0; i < values.length; i++) {
      left = Math.min(left, values[i] - hi[i] - fee)
      right = Math.max(right, values[i] - lo[i] + fee)
    }
    const at = (v: number, i: number, level: number) => {
      const delta = v - level - current[i]
      const y = fee === 0 ? v - level : current[i] + Math.sign(delta) * Math.max(0, Math.abs(delta) - fee)
      return clamp(y, lo[i], hi[i])
    }
    for (let k = 0; k < 48; k++) {
      const mid = (left + right) / 2
      if (values.reduce((n, v, i) => n + at(v, i, mid), 0) > wanted) left = mid
      else right = mid
    }
    return values.map((v, i) => at(v, i, (left + right) / 2))
  }
  const zero = x.map(() => 0)
  const free = shift(
    x,
    zero,
    x.map(() => limit),
    total,
    penalty,
  )
  if (totalChange(free, current) <= turnover + eps) return free
  const net = total - sum(current)
  const buys = shift(
    difference(x, current),
    zero,
    current.map((v) => Math.max(0, limit - v)),
    (turnover + net) / 2,
  )
  const sells = shift(
    difference(current, x),
    current.map((v) => Math.max(0, v - limit)),
    current,
    (turnover - net) / 2,
  )
  return current.map((v, i) => v + buys[i] - sells[i])
}

// 20 期内的跟踪方差、组合方差加一次性双向成本。risk 为两类方差之间的权重。
export function solveWeights(
  assets: Asset[],
  returns: number[][],
  { limit, turnover, risk, feeBp, maxTracking }: Constraints,
) {
  const current = assets.map((a) => a.current),
    goal = assets.map((a) => a.goal)
  const free = assets.flatMap((a, i) => (a.locked ? [] : [i]))
  const baseline = free.map((i) => current[i])
  const budget = sum(free.map((i) => goal[i]))
  const fixed = sum(assets.map((a) => (a.locked ? Math.abs(a.goal - a.current) : 0)))
  if (
    !assets.length ||
    [...current, ...goal, limit, turnover, risk, feeBp, maxTracking ?? 0].some((x) => !Number.isFinite(x) || x < 0) ||
    limit > 1 ||
    risk > 1 ||
    sum(goal) > 1 + eps
  )
    return { issue: 'input' } as const
  if (assets.some((a) => a.locked && a.goal > limit + eps)) return { issue: 'locked' } as const
  if (budget > free.length * limit + eps) return { issue: 'limit' } as const
  const capped = baseline.map((x) => Math.min(x, limit))
  const minimum = fixed + totalChange(capped, baseline) + Math.abs(sum(capped) - budget)
  if (turnover + eps < minimum) return { issue: 'turnover', minimum } as const
  if (
    returns.length !== assets.length ||
    returns.some((r) => r.length < MIN_RETURNS || r.length !== returns[0].length || !r.every(Number.isFinite))
  )
    return { issue: 'history' } as const
  const cov = covariance(returns)
  const bound = Math.max(...free.map((i) => sum(free.map((j) => Math.abs(cov[i][j])))), 1e-12)
  const step = 1 / bound
  // 增加跟踪方差的拉格朗日乘子后，归一化的波动与成本系数同乘 scale = 1/(1+λ)。
  function solve(scale: number) {
    const penalty = ((feeBp / 10000) * step * scale) / 20
    let weights = goal.slice()
    let momentum = weights
    if (free.length)
      for (let iter = 0; iter < 500; iter++) {
        const active = momentum.map((v, i) => v - (1 - risk * scale) * goal[i])
        const x = free.map((i) => momentum[i] - step * dot(cov[i], active))
        const next = goal.slice()
        project(x, baseline, budget, limit, turnover - fixed, penalty).forEach((w, j) => {
          next[free[j]] = w
        })
        const movement = totalChange(next, weights)
        momentum = next.map((w, i) => w + (iter / (iter + 3)) * (w - weights[i]))
        weights = next
        if (movement < eps && iter > 0) break
        if (iter === 499) return null
      }
    return { weights, after: portfolioRisk(cov, weights, goal) }
  }
  const initial = solve(1)
  if (!initial) return { issue: 'unstable' } as const
  let best = initial
  if (maxTracking !== undefined && initial.after.tracking > maxTracking + eps) {
    const floor = solve(0)
    if (!floor) return { issue: 'unstable' } as const
    if (floor.after.tracking > maxTracking + eps) return { issue: 'tracking', minimum: floor.after.tracking } as const
    best = floor
    let low = 0,
      high = 1
    for (let i = 0; i < 22; i++) {
      const mid = (low + high) / 2
      const fit = solve(mid)
      if (!fit) return { issue: 'unstable' } as const
      if (fit.after.tracking > maxTracking) high = mid
      else {
        best = fit
        low = mid
      }
    }
  }
  const { weights, after } = best
  const traded = totalChange(weights, current)
  if (
    Math.abs(sum(weights) - sum(goal)) > 1e-7 ||
    traded > turnover + 1e-7 ||
    weights.some((w) => !Number.isFinite(w) || w < -eps || w > limit + eps)
  )
    return { issue: 'unstable' } as const
  return {
    issue: null,
    weights,
    cov,
    traded,
    costBp: traded * feeBp,
    before: portfolioRisk(cov, current, goal),
    after,
  } as const
}

// 对执行路径实际给出的逐项权重重算，绝不以求解器的可行性代替整手化后的核对。
export function checkRounded(cov: number[][], assets: Asset[], rounded: (number | null)[], rules: Constraints) {
  if (rounded.length !== assets.length || !rounded.every((x): x is number => x !== null && Number.isFinite(x)))
    return null
  const goal = assets.map((a) => a.goal)
  const active = difference(rounded, goal)
  const tracking = portfolioRisk(cov, rounded, goal).tracking
  const traded = totalChange(
    rounded,
    assets.map((a) => a.current),
  )
  const cash = 1 - sum(rounded) - (traded * rules.feeBp) / 10000
  const cashTarget = 1 - sum(goal)
  if (!Number.isFinite(tracking + traded + cash)) return null
  const attribution = cov.map((row, i) => {
    const marginal = dot(row, active)
    return {
      active: active[i],
      marginal,
      contribution: tracking > 0 ? (active[i] * marginal) / tracking : 0,
      outside: rounded[i] < -eps || rounded[i] > rules.limit + eps,
      moved: assets[i].locked && Math.abs(active[i]) > eps,
    }
  })
  return {
    tracking,
    traded,
    cash,
    cashTarget,
    attribution,
    excess: Math.max(0, tracking - (rules.maxTracking ?? Infinity)),
    overTurnover: traded > rules.turnover + eps,
    shortCash: cash < cashTarget - eps,
  }
}

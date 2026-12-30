// SPDX-License-Identifier: AGPL-3.0-only
import { D, ZERO, oddLot, type Dec } from '@katanaview/ledger'

type Band = { low: number; costs: (bigint | undefined)[]; picks: number[] }

/** A 股按股分配。买入按持仓加权，卖出按可卖量加权（也是上限）。 */
export function splitLots(total: Dec, weights: readonly Dec[], step: number, min: number, balances?: readonly Dec[]) {
  const weight = weights.map((w) => BigInt(w.toFixed()))
  const sum = weight.reduce((a, b) => a + b, 0n)
  if (!sum) return { shares: weights.map(() => ZERO), rest: total }
  const target = Math.min(total.integerValue(D.ROUND_DOWN).toNumber(), balances ? Number(sum) : Infinity)
  const increment = new D(step)
  const minimum = new D(min)
  const oddLots = balances?.map((balance) => oddLot(balance, increment, minimum).toNumber())
  // 每户向下取整损失不到一个起报量。最优解里若一户超比例两手以上、另一户少一手以上，
  // 可转一手（主板）或起报量（科创、北交）严格减少偏差。因此任一后缀的正负偏差
  // 都不超过 2 × 户数 × 起报量。窗口随户数增长，与总股数无关。
  const limit = 2 * weights.length * min
  function solve(goal: number, radius: number) {
    const bands: Band[] = []
    let next: Band = { low: 0, costs: [0n], picks: [] }
    let suffix = 0n
    for (let i = weights.length - 1; i >= 0; i--) {
      const ideal = BigInt(goal) * weight[i]
      suffix += ideal
      const center = Number(suffix / sum)
      const low = Math.max(0, center - radius),
        high = Math.min(goal, center + radius)
      const costs: (bigint | undefined)[] = new Array(high - low + 1)
      const picks: number[] = new Array(high - low + 1)
      const cap = balances ? Math.min(goal, Number(weight[i])) : goal
      // 固定总量时，最小化超配之和等价于最小化绝对偏差和。乘总权重以免除法舍入。
      // 在理想份额两侧，代价分别为常数和斜率为 1 的直线。按步长分组滑窗取最小值。
      const pivot = Number(ideal / sum)
      function range(first: number, last: number, over: boolean) {
        if (first > last) return
        const top = first + Math.floor((last - first) / step) * step
        for (let residue = 0; residue < step; residue++) {
          const queue: number[] = []
          const values: bigint[] = []
          let head = 0
          for (
            let j = residue;
            next.low + j + first <= Math.min(high, next.low + next.costs.length - 1 + top);
            j += step
          ) {
            // 后缀已全部入队后直接跳到输出窗口，避免逐股遍历两窗之间的空档。
            if (j >= next.costs.length && next.low + j + first < low) {
              j += Math.ceil((low - next.low - first - j) / step) * step
              if (next.low + j + first > high) break
            }
            const left = next.low + j
            const amount = left + first
            const cost = next.costs[j]
            if (cost !== undefined) {
              const value = over ? cost - BigInt(left) * sum : cost
              while (queue.length > head && values[values.length - 1] > value) {
                queue.pop()
                values.pop()
              }
              queue.push(left)
              values.push(value)
            }
            while (head < queue.length && queue[head] < amount - top) head++
            if (amount < low || head === queue.length) continue
            const index = amount - low
            const score = values[head] + (over ? BigInt(amount) * sum - ideal : 0n)
            const qty = amount - queue[head]
            const prior = costs[index]
            if (prior === undefined || score < prior || (score === prior && qty > picks[index])) {
              costs[index] = score
              picks[index] = qty
            }
          }
        }
      }
      function progression(start: number, end: number) {
        range(start, Math.min(end, pivot), false)
        range(start + Math.max(0, Math.floor((pivot - start) / step) + 1) * step, end, true)
      }
      progression(0, 0)
      progression(min, cap)
      const odd = oddLots?.[i] ?? 0
      if (odd > 0) progression(odd, min === step ? cap : Math.min(cap, odd))
      next = { low, costs, picks }
      bands[i] = next
    }
    let amount = goal
    while (amount >= next.low && next.costs[amount - next.low] === undefined) amount--
    return { amount, bands, score: next.costs[goal - next.low] }
  }
  // 任一后缀的偏差不超过全体超配之和。已凑足且代价落在窗口内，就排除了窗口外的更优解。
  const narrow = solve(target, min)
  const radius = narrow.score === undefined ? limit : Math.min(limit, Number((narrow.score + sum - 1n) / sum))
  const first = radius <= min && narrow.amount === target ? narrow : solve(target, radius)
  const { amount, bands } = first.amount === target ? first : solve(first.amount, limit)
  let left = amount
  const shares = bands.map(({ low, picks }) => {
    const qty = picks[left - low]
    left -= qty
    return new D(qty)
  })
  return { shares, rest: total.minus(amount) }
}

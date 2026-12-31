// SPDX-License-Identifier: AGPL-3.0-only
type Target = { time: number; weights: Map<string, number> }

// 每个收盘先按原持仓估值，再按当时已生效的目标换仓。未分配部分保留现金。
export function dynamicBenchmark(times: number[], prices: Map<string, Map<number, string>>, schedules: Target[]) {
  const targets = schedules.filter((s) => Number.isFinite(s.time)).sort((a, b) => a.time - b.time)
  const values: (number | null)[] = times.map(() => null)
  const weights = times.map(() => new Map<string, number>())
  let cash = 1
  let shares = new Map<string, number>()
  let next = 0
  let applied = 0
  let changes = 0
  for (const [i, time] of times.entries()) {
    if (!Number.isFinite(time) || (i && time <= times[i - 1])) break
    while (next < targets.length && targets[next].time <= time) next++
    if (!next) continue

    const price = (symbol: string) => {
      const p = Number(prices.get(symbol)?.get(time))
      return p > 0 && Number.isFinite(p) ? p : NaN
    }
    const held = new Map<string, number>()
    let nav = cash
    for (const [symbol, qty] of shares) {
      const value = price(symbol) * qty
      held.set(symbol, value)
      nav += value
    }
    if (!(nav > 0) || !Number.isFinite(nav)) continue
    if (next !== applied) {
      const target = targets[next - 1].weights
      let total = 0
      const orders = new Map<string, number>()
      for (const [symbol, fraction] of target) {
        total += fraction
        if (fraction !== 0) orders.set(symbol, (nav * fraction) / price(symbol))
      }
      // 缺价时不执行半笔调仓。下一个有效时点仍以原份额估值。
      if (
        !Number.isFinite(total) ||
        total > 1 + 1e-12 ||
        [...orders.values()].some((q) => !Number.isFinite(q) || q <= 0)
      )
        continue
      if (applied) changes++
      applied = next
      shares = orders
      cash = nav * Math.max(0, 1 - total)
      weights[i] = new Map(target)
    } else {
      for (const [symbol, value] of held) weights[i].set(symbol, value / nav)
    }
    values[i] = nav - 1
  }
  return { values, weights, changes }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, ZERO, type Dec } from '@katanaview/ledger'
import type { replayEquity } from './equity-replay'
import { dynamicBenchmark } from './dynamic-benchmark'

type Points = ReturnType<typeof replayEquity>
type Schedule = Parameters<typeof dynamicBenchmark>[2]
export type ReplayConfig = { rates: Map<number, string>; schedules: Schedule }
export function parseReplayCsv(text: string, symbols: string[]): ReplayConfig {
  const rates = new Map<number, string>(),
    weights = new Map<number, Map<string, number>>()
  for (const row of text.trim().split(/\r?\n/)) {
    const [at, symbol, raw, ...rest] = row.split(',').map((v) => v.trim())
    if (at === 'time' && symbol === 'symbol') continue
    const time = Date.parse(at),
      value = Number(raw)
    if (rest.length || !raw || !Number.isSafeInteger(time) || !/(Z|[+-]\d\d:\d\d)$/.test(at) || !Number.isFinite(value))
      throw Error()
    if (symbol === 'USDT/CNY') {
      if (value <= 0 || rates.has(time)) throw Error()
      rates.set(time, String(value))
    } else {
      if (!symbols.includes(symbol) || value < 0 || value > 1) throw Error()
      const entries = weights.get(time) ?? new Map<string, number>()
      if (entries.has(symbol)) throw Error()
      entries.set(symbol, value)
      weights.set(time, entries)
      if ([...entries.values()].reduce((a, b) => a + b, 0) > 1 + 1e-12) throw Error()
    }
  }
  if (!weights.size && !rates.size) throw Error()
  return { rates, schedules: [...weights].map(([time, weights]) => ({ time, weights })) }
}

export function mergeReplay(local: Points, foreign: Points, rates: Map<number, string>) {
  const other = new Map(foreign.map((p) => [p.snapshot.time, p]))
  const fx = [...rates].sort(([a], [b]) => a - b)
  const points: Points = []
  const booked = new Map<string, Dec>(),
    marks = new Map<string, Dec>()
  const used = new Map<number, string>()
  let i = 0,
    external = ZERO
  let previous: Points[number] | undefined,
    priorRate = ZERO
  for (const p of local) {
    const t = p.snapshot.time,
      q = other.get(t)
    if (!q) continue
    while (i < fx.length && fx[i][0] <= t) i++
    if (!i || t - fx[i - 1][0] > 86400000 || Number(fx[i - 1][1]) <= 0) continue
    const rate = dec(fx[i - 1][1])
    used.set(t, fx[i - 1][1])
    const translate = (target: Map<string, Dec>, now: Map<string, Dec>, prev?: Map<string, Dec>) => {
      for (const key of new Set([...now.keys(), ...(prev?.keys() ?? [])])) {
        const change = (now.get(key) ?? ZERO).minus(prev?.get(key) ?? ZERO)
        target.set(key, (target.get(key) ?? ZERO).plus(change.times(rate)))
      }
    }
    if (previous) {
      translate(booked, q.bySource, previous.bySource)
      translate(marks, q.marks, previous.marks)
      booked.set('fx', (booked.get('fx') ?? ZERO).plus(dec(previous.snapshot.equity).times(rate.minus(priorRate))))
      external = external.plus(q.external.minus(previous.external).times(rate))
    }
    const sum = (a: Map<string, Dec>, b: Map<string, Dec>) => {
      const result = new Map(a)
      for (const [k, v] of b) result.set(k, (result.get(k) ?? ZERO).plus(v))
      return result
    }
    const equity = dec(p.snapshot.equity).plus(rate.times(q.snapshot.equity))
    const unrealized = dec(p.snapshot.unrealized!).plus(rate.times(q.snapshot.unrealized!))
    const flows = p.external.plus(external)
    points.push({
      snapshot: {
        ...p.snapshot,
        equity: canon(equity),
        wallet: canon(equity.minus(unrealized)),
        unrealized: canon(unrealized),
      },
      bySource: sum(p.bySource, booked),
      marks: sum(p.marks, marks),
      external: flows,
      adjusted: equity.minus(flows),
    })
    priorRate = rate
    previous = q
  }
  return { points, used }
}
export function benchmarkPath(
  times: number[],
  prices: Map<string, Map<number, string>>,
  schedule: Schedule,
  rebalance: boolean,
) {
  const keys = [...prices.keys()]
  const targets: Schedule = []
  let date = -1
  for (const t of times) {
    const next = Math.floor((t + 8 * 3600000) / 86400000)
    if (next === date || (!rebalance && targets.length)) continue
    const available = keys.filter((s) => Number(prices.get(s)?.get(t)) > 0)
    if (!available.length) continue
    targets.push({ time: t, weights: new Map(available.map((s) => [s, 1 / available.length])) })
    date = next
  }
  return dynamicBenchmark(times, prices, schedule.length ? schedule : targets)
}

export function combinedReturn(points: Points) {
  let growth = dec('1')
  for (let i = 1; i < points.length; i++) {
    const before = dec(points[i - 1].snapshot.equity)
    const after = dec(points[i].snapshot.equity)
    if (!before.gt(0) || after.lt(0)) return null
    growth = growth.times(after.minus(points[i].external.minus(points[i - 1].external)).div(before))
  }
  return growth.minus(1).toString()
}

// Rolling information ratios use the last 20 observed intervals, without annualization.
export function relativeSeries(points: Points, index: (number | null)[]) {
  const returns: number[] = [],
    excess: (number | null)[] = [],
    ratios: number[] = []
  for (let i = 1; i < points.length; i++) {
    const before = Number(points[i - 1].snapshot.equity)
    const net = Number(points[i].adjusted.minus(points[i - 1].adjusted))
    if (!(before > 0)) return null
    const r = net / before
    returns.push(r * 10000)
    const v = index[i],
      u = index[i - 1]
    excess.push(v === null || u === null ? null : r - ((1 + v) / (1 + u) - 1))
    if (excess.length < 20) continue
    const window = excess.slice(-20).filter((x): x is number => x !== null)
    if (window.length !== 20) continue
    const avg = window.reduce((a, b) => a + b, 0) / 20
    const sd = Math.sqrt(window.reduce((a, b) => a + (b - avg) ** 2, 0) / 19)
    if (sd > 1e-12) ratios.push(avg / sd)
  }
  const bins = [-10, -5, -2, -1, 0, 1, 2, 5, 10, Infinity].map((end, i, edges) => {
    const start = edges[i - 1] ?? -Infinity
    return {
      key: String(i),
      label: i === 0 ? '<−10' : end === Infinity ? '≥10' : start + '–' + end,
      count: returns.filter((x) => x >= start && x < end).length,
      tone: end <= 0 ? ('down' as const) : ('up' as const),
    }
  })
  return { ratios, bins, returnsBp: returns }
}

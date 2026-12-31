// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect } from 'vite-plus/test'
import { dec, ZERO, type AccountSnapshot } from '@katanaview/ledger'
import { mergeReplay, combinedReturn, parseReplayCsv, relativeSeries, benchmarkPath } from './merge-replay'
import { replayBreakdown } from './equity-replay'
const sample = (time: number, equity: number, flows = 0, profit = 0) => {
  const snapshot: AccountSnapshot = {
    id: String(time),
    accountId: 'sim',
    rev: 0,
    deletedAt: null,
    batchId: 'sim',
    currency: 'CNY',
    origin: 'ui',
    source: 'derived',
    reason: 'timer',
    time,
    wallet: String(equity),
    unrealized: '0',
    equity: String(equity),
  }
  return {
    snapshot,
    adjusted: dec(String(equity - flows)),
    marks: new Map([['strategy:A', ZERO]]),
    external: dec(String(flows)),
    bySource: new Map([['strategy:A', dec(String(profit))]]),
  }
}
it('uses the last known FX fixing, separates principal and revaluation and reconciles gains', () => {
  const a = [sample(1, 100), sample(2, 101, 0, 1), sample(3, 101, 0, 1)]
  const b = [sample(1, 10), sample(2, 16, 5, 1), sample(3, 14, 5, -1)]
  const { points } = mergeReplay(
    a,
    b,
    new Map([
      [3, '8'],
      [1, '7'],
      [4, '30'],
    ]),
  )
  expect(points.map((p) => p.snapshot.equity)).toEqual(['170', '213', '213'])
  expect(points.map((p) => p.adjusted.toString())).toEqual(['170', '178', '178'])
  expect(points[2].bySource.get('fx')?.toString()).toBe('16')
  expect(points[2].bySource.get('strategy:A')?.toString()).toBe('-8')
  expect(Number(combinedReturn(points))).toBeCloseTo(8 / 170)
  expect(mergeReplay(a, b, new Map([[4, '10']])).points).toHaveLength(0)
})
it('validates timestamped schedules and accepts a separate FX history', () => {
  const head = '2026-01-02T00:00:00Z,'
  const parsed = parseReplayCsv(head + 'USDT/CNY,7.1\n' + head + 'X,0.7', ['X'])
  expect(parsed.rates.get(Date.parse(head.slice(0, -1)))).toBe('7.1')
  expect(parsed.schedules[0].weights.get('X')).toBe(0.7)
  for (const bad of ['X,-1', 'X,1.01', 'X,0.7\n' + head + 'X,0.1', 'USDT/CNY,0', 'Y,1'])
    expect(() => parseReplayCsv(head + bad, ['X'])).toThrow()
})
it('resets at the next session and separates risk across two independent factors', () => {
  const ts = [0, 1, 2, 86400000, 86400001]
  const prices = (values: number[]) => new Map([['X', new Map(ts.map((t, i) => [t, String(values[i])]))]])
  const x = prices([100, 105, 110, 105, 108]),
    y = prices([100, 100, 105, 101, 103])
  const basket = new Map([...x, ['Y', y.get('X')!] as const])
  const index = benchmarkPath(ts, basket, [], true)
  expect(index.changes).toBe(1)
  expect(index.weights[3].get('X')).toBe(0.5)
  const p = ts.map((t, i) => sample(t, 100 + i * i, 0, i * i))
  const { rows, risk } = replayBreakdown(p, x, y)
  expect(risk?.singular).toBe(false)
  const r = rows[0].part!
  expect(r.first! + r.other! + r.remainder!).toBeCloseTo(r.contribution!)
  expect(replayBreakdown(p, x, x).risk?.singular).toBe(true)
  expect(relativeSeries(p, index.values)?.bins.reduce((a, b) => a + b.count, 0)).toBe(4)
})

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { factorAttribution, parseFactorCsv } from './portfolio-factors'

const times = Array.from({ length: 7 }, (_, i) => Date.UTC(2026, 0, i + 1))
const inputs = [
  [1, 1, 2],
  [0, 1, 0],
  [-1, 0, -1],
  [1, 2, -1],
  [0, -1, 2],
  [2, 1, 3],
]
const csv = [
  'time,A,B,C',
  ...inputs.map(([a, b, c], i) => [new Date(times[i + 1]).toISOString(), a + '%', b / 100, c / 100].join(',')),
].join('\n')
let net = 0
const points = times.map((time, i) => {
  if (i) {
    const [a, b, c] = inputs[i - 1]
    net += 2 * a - 3 * b + 5 * c + 1
  }
  return {
    snapshot: { time },
    adjusted: dec(String(net)),
    bySource: new Map([['strategy:alpha', dec(String(net * 2))]]),
  }
})

it('reconciles 3-factor P&L and variance with intercept, brush and strategy selection', () => {
  const data = parseFactorCsv(csv)
  const report = factorAttribution(points, data)
  if (report.status !== 'ok') throw Error(report.status)
  expect(report.rows[0].beta).toBeCloseTo(200)
  expect(report.rows[1].beta).toBeCloseTo(-300)
  expect(report.rows[2].beta).toBeCloseTo(500)
  expect(report.explained).toBeCloseTo(1)
  expect(report.remaining).toBeCloseTo(6)
  expect(report.net).toBe(net)
  const selected = factorAttribution(points.slice(1), data, 'strategy:alpha')
  if (selected.status !== 'ok') throw Error(selected.status)
  expect(selected.count).toBe(5)
  expect(selected.rows[0].beta).toBeCloseTo(400)
  expect(selected.remaining).toBeCloseTo(10)
})

it('withholds results on mismatched endpoints, insufficient samples, missing cells and dependent columns', () => {
  const data = parseFactorCsv(csv)
  expect(factorAttribution(points.slice(2), data).status).toBe('short')
  data.rows.delete(times[1])
  expect(factorAttribution(points, data).status).toBe('missing')
  expect(() => parseFactorCsv(csv + '\n' + times[1] + ',1,2,3')).toThrow()
  expect(() => parseFactorCsv(csv + '\n' + times[0] + ',1,,3')).toThrow()
  const dependent = parseFactorCsv(
    ['time,A,B', ...inputs.map(([a], i) => [times[i + 1], a, a * 2].join(','))].join('\n'),
  )
  expect(factorAttribution(points, dependent).status).toBe('singular')
})

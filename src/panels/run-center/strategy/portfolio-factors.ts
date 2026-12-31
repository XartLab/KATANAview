// SPDX-License-Identifier: AGPL-3.0-only
import { ZERO, type Dec } from '@katanaview/ledger'
import { covariance } from './portfolio-optimizer'

export type FactorCsv = { names: string[]; rows: Map<number, number[]> }
export type FactorPoint = { snapshot: { time: number }; adjusted: Dec; bySource: ReadonlyMap<string, Dec> }

const fields = (line: string) => line.split(',').map((v) => v.trim().replace(/^"([^"]*)"$/, '$1'))

export function parseFactorCsv(text: string): FactorCsv {
  const [header, ...lines] = text.trim().split(/\r?\n/)
  const [at, ...names] = fields(header)
  if (
    at !== 'time' ||
    !names.length ||
    names.length > 8 ||
    !lines.length ||
    names.some((n) => !n.trim() || n === 'time') ||
    new Set(names).size !== names.length
  )
    throw Error()
  const rows = new Map<number, number[]>()
  for (const line of lines) {
    const [stamp, ...cells] = fields(line)
    const time = /^\d{13}$/.test(stamp)
      ? Number(stamp)
      : /^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp)
        ? Date.parse(stamp)
        : NaN
    if (!Number.isSafeInteger(time) || rows.has(time) || cells.length !== names.length) throw Error()
    rows.set(
      time,
      cells.map((raw) => {
        if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i.test(raw)) throw Error()
        const value = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw)
        if (!Number.isFinite(value)) throw Error()
        return value
      }),
    )
  }
  return { names, rows }
}

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0)
const centered = (xs: number[]) => {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length
  return xs.map((x) => x - mean)
}

// Reorthogonalize the centered columns to avoid inverting a nearly singular covariance matrix.
function regress(columns: number[][], pnl: number[]) {
  const q: number[][] = [],
    r: number[][] = [],
    beta: number[] = []
  for (const column of columns) {
    const v = centered(column)
    const scale = Math.sqrt(dot(v, v))
    const projection = q.map(() => 0)
    for (let pass = 0; pass < 2; pass++) {
      for (const [i, basis] of q.entries()) {
        const part = dot(basis, v)
        projection[i] += part
        for (let j = 0; j < v.length; j++) v[j] -= part * basis[j]
      }
    }
    const norm = Math.sqrt(dot(v, v))
    if (
      !Number.isFinite(norm) ||
      !(norm > scale * 1e-8) ||
      scale <= Math.sqrt(dot(column, column)) * Number.EPSILON * 16
    )
      return null
    r.push([...projection, norm])
    q.push(v.map((x) => x / norm))
  }
  const y = centered(pnl)
  for (let i = q.length - 1; i >= 0; i--) {
    let projection = dot(q[i], y)
    for (let j = i + 1; j < q.length; j++) projection -= r[j][i] * beta[j]
    beta[i] = projection / r[i][i]
  }
  return beta
}

export function factorAttribution(points: readonly FactorPoint[], data: FactorCsv, focus?: string) {
  const ends = points.slice(1)
  const matched = ends.flatMap((p) => {
    const row = data.rows.get(p.snapshot.time)
    return row ? [row] : []
  })
  const coverage = { count: matched.length, total: ends.length }
  if (matched.length !== ends.length)
    return {
      ...coverage,
      status: 'missing' as const,
      missing: ends.find((p) => !data.rows.has(p.snapshot.time))?.snapshot.time,
    }
  if (ends.length < data.names.length + 2) return { ...coverage, status: 'short' as const }
  const value = (p: FactorPoint) => (focus === undefined ? p.adjusted : (p.bySource.get(focus) ?? ZERO))
  const pnl = ends.map((p, i) => Number(value(p).minus(value(points[i]))))
  const columns = data.names.map((_, i) => matched.map((row) => row[i]))
  const beta = regress(columns, pnl)
  if (!beta) return { ...coverage, status: 'singular' as const }
  const [variance, ...cross] = covariance([pnl, ...columns])[0]
  if (!(variance > 0) || !Number.isFinite(variance)) return { ...coverage, status: 'flat' as const }
  const rows = data.names.map((name, i) => ({
    name,
    beta: beta[i],
    share: (beta[i] * cross[i]) / variance,
    gain: beta[i] * columns[i].reduce((s, x) => s + x, 0),
  }))
  if (rows.some((r) => ![r.beta, r.gain, r.share].every(Number.isFinite)))
    return { ...coverage, status: 'singular' as const }
  const explained = rows.reduce((s, r) => s + r.share, 0)
  const net = Number(value(points[points.length - 1]).minus(value(points[0])))
  return {
    ...coverage,
    status: 'ok' as const,
    rows,
    net,
    explained,
    remaining: net - rows.reduce((s, r) => s + r.gain, 0),
  }
}

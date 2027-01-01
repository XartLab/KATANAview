// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'

// 用独立的 JS 实现逐根核对引擎的 MACD（SMA 起步）和 Pine 手册中的 Supertrend。

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

function walk(count: number): PineBar[] {
  let seed = 20261228
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  let close = 100
  return Array.from({ length: count }, (_, index) => {
    const open = close
    close = Math.max(1, open * (1 + (random() - 0.5) * 0.03))
    const high = Math.max(open, close) * (1 + random() * 0.006)
    const low = Math.min(open, close) * (1 - random() * 0.006)
    return [1.7e12 + index * 300_000, open, high, low, close, 100 + random() * 900]
  })
}
const BARS = walk(400)
type Series = (number | null)[]

async function lines(body: string, names: string[]): Promise<Series[]> {
  const pine = await loadPine(wasm)
  const source = `//@version=6\nindicator("t")\n${body}\n${names.map((n) => `plot(${n}, "${n}")`).join('\n')}\n`
  const result = pine.run({ source, bars: BARS, intervalMs: 300_000, ticker: 'SIM1', tick: 0.01 })
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics ?? result))
  return names.map((n) => result.plots.find((plot) => plot.title === n)!.values)
}

/** 本引擎的 EMA 用前 length 个有效值的简单平均起步，之后 alpha = 2 / (length + 1)。 */
function ema(values: Series, length: number): Series {
  const out: Series = values.map(() => null)
  let sum = 0
  let seen = 0
  let last: number | null = null
  values.forEach((value, i) => {
    if (value === null) return
    if (last === null) {
      sum += value
      seen += 1
      if (seen === length) {
        last = sum / length
        out[i] = last
      }
    } else {
      last = (value * 2) / (length + 1) + (last * (length - 1)) / (length + 1)
      out[i] = last
    }
  })
  return out
}

function expectSame(got: Series, want: Series, label: string) {
  let compared = 0
  want.forEach((value, i) => {
    if (value === null) {
      expect(got[i], `${label} 第 ${i} 根应为 na`).toBeNull()
      return
    }
    expect(got[i], `${label} 第 ${i} 根`).not.toBeNull()
    expect(Math.abs(got[i]! - value), `${label} 第 ${i} 根`).toBeLessThan(1e-9)
    compared += 1
  })
  expect(compared, `${label} 比了几根`).toBeGreaterThan(100)
}

describe('ta.macd', () => {
  it('连续 na 不重复推进信号线，恢复后与删去缺口一致', async () => {
    const [m, s, h] = await lines('[m,s,h] = ta.macd(bar_index == 5 or bar_index == 6 ? na : close, 2, 3, 2)', [
      'm',
      's',
      'h',
    ])
    const values = BARS.map((bar, i) => (i === 5 || i === 6 ? null : bar[4]))
    const fast = ema(values, 2)
    const slow = ema(values, 3)
    const macd = fast.map((v, i) => (v === null || slow[i] === null || values[i] === null ? null : v - slow[i]!))
    const signal = ema(macd, 2)
    for (const line of [m!, s!, h!]) expect(line.slice(5, 7)).toEqual([line[4], line[4]])
    expectSame(s!.slice(7), signal.slice(7), 'signal')
  })

  const close = BARS.map((bar) => bar[4])
  for (const [fast, slow, signal] of [
    [12, 26, 9],
    [5, 35, 5],
    [5, 26, 9],
    [12, 35, 9],
    [12, 26, 5],
  ] as const)
    it(`${fast}/${slow}/${signal} 与 SMA 起步的参考值逐根一致`, async () => {
      const [m, s, h] = await lines(`[m, s, h] = ta.macd(close, ${fast}, ${slow}, ${signal})`, ['m', 's', 'h'])
      const f = ema(close, fast)
      const sl = ema(close, slow)
      const line = f.map((v, i) => (v === null || sl[i] === null ? null : v - sl[i]!))
      const sig = ema(line, signal)
      expectSame(m!, line, 'macd')
      expectSame(s!, sig, 'signal')
      expectSame(
        h!,
        line.map((v, i) => (v === null || sig[i] === null ? null : v - sig[i]!)),
        'hist',
      )
    })

  it('12/26/9 与 5/35/5 的结果不同，第一个有值的位置也不同', async () => {
    const [a] = await lines('[m, s, h] = ta.macd(close, 12, 26, 9)', ['m'])
    const [b] = await lines('[m, s, h] = ta.macd(close, 5, 35, 5)', ['m'])
    expect(a!.findIndex((v) => v !== null)).toBe(25)
    expect(b!.findIndex((v) => v !== null)).toBe(34)
  })
})

/** 手册里的 pine_supertrend：ta.atr（RMA，前 length-1 根是 na）、两条带向价格一侧收紧，方向 -1 是上升（线在价格下面）。 */
function supertrend(factor: number, length: number): { line: Series; direction: Series } {
  const n = BARS.length
  const tr = BARS.map((bar, i) => {
    const [, , high, low] = bar
    const prev = i > 0 ? BARS[i - 1]![4] : null
    return prev === null ? high - low : Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev))
  })
  const atr: Series = Array(n).fill(null)
  for (let i = length - 1; i < n; i += 1)
    atr[i] =
      i === length - 1
        ? tr.slice(0, length).reduce((a, b) => a + b, 0) / length
        : (atr[i - 1]! * (length - 1) + tr[i]!) / length
  const line: Series = Array(n).fill(null)
  const direction: Series = Array(n).fill(1)
  let upper = 0
  let lower = 0
  let prevUpper = 0
  let prevLower = 0
  for (let i = 0; i < n; i += 1) {
    const [, , high, low, close] = BARS[i]!
    const mid = (high + low) / 2
    const a = atr[i]
    let up = a === null ? NaN : mid + factor * a
    let lo = a === null ? NaN : mid - factor * a
    prevLower = i > 0 && Number.isFinite(lower) ? lower : 0
    prevUpper = i > 0 && Number.isFinite(upper) ? upper : 0
    const prevClose = i > 0 ? BARS[i - 1]![4] : NaN
    lo = lo > prevLower || prevClose < prevLower ? lo : prevLower
    up = up < prevUpper || prevClose > prevUpper ? up : prevUpper
    lower = lo
    upper = up
    let dir: number
    if (i === 0 || atr[i - 1] === null) dir = 1
    else if (line[i - 1] === prevUpper) dir = close > up ? -1 : 1
    else dir = close < lo ? 1 : -1
    if (a !== null) {
      line[i] = dir === -1 ? lo : up
      direction[i] = dir
    }
  }
  return { line, direction }
}

describe('ta.supertrend', () => {
  it('预热期方向为 1、线为 na，直接 plot 与解构首项一致', async () => {
    const [line, direction, scalar] = await lines('[st, dir] = ta.supertrend(3, 3)', [
      'st',
      'dir',
      'ta.supertrend(3, 3)',
    ])
    expect(line!.slice(0, 2)).toEqual([null, null])
    expect(scalar).toEqual(line)
    expect(direction!.slice(0, 3)).toEqual([1, 1, 1])
  })

  for (const [factor, length] of [
    [3, 10],
    [2, 7],
  ] as const)
    it(`(${factor}, ${length}) 与手册定义逐根一致：线与方向`, async () => {
      const [s, d] = await lines(`[s, d] = ta.supertrend(${factor}, ${length})`, ['s', 'd'])
      const want = supertrend(factor, length)
      expectSame(s!, want.line, 'supertrend')
      expectSame(d!, want.direction, 'direction')
    })
})

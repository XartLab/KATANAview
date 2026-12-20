// SPDX-License-Identifier: AGPL-3.0-only
// 日线基础读数对 TSP compute_indicators 的金样例（basics.vectors.json），经原生模块逐根对上。
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { ashareDailyBasics, nativeModulePath } from './index.ts'

type Case = {
  name: string
  close: (number | null)[]
  volume: (number | null)[]
  momentum5: (number | null)[]
  momentum20: (number | null)[]
  volumeRatio5: (number | null)[]
  rsi14: (number | null)[]
}
const { cases } = JSON.parse(readFileSync(new URL('./basics.vectors.json', import.meta.url), 'utf8')) as {
  cases: Case[]
}

const column = (values: readonly (number | null)[]) => Float64Array.from(values, (value) => value ?? Number.NaN)
// 涨幅与量比取 1e-12 绝对误差（连乘与 polars 的「收 ÷ N 天前收 − 1」差在约 20 次乘除的舍入）；
// RSI 在 0–100 上取 1e-9（递推与 ewm_mean 同式；TSP 写库前四舍五入到两位，远比它粗）。
const near = (actual: Float64Array, expected: readonly (number | null)[], tolerance: number, from = 0) => {
  expect(actual.length).toBe(expected.length)
  for (let at = from; at < expected.length; at += 1) {
    const want = expected[at]
    if (want === null) expect([at, actual[at]]).toEqual([at, Number.NaN])
    else expect(Math.abs(actual[at]! - want), `第 ${at} 根：${actual[at]} 对 ${want}`).toBeLessThanOrEqual(tolerance)
  }
}

describe.skipIf(!existsSync(nativeModulePath()))('日线基础读数（原生模块）', () => {
  it.each(cases)('$name', ({ close, volume, momentum5, momentum20, volumeRatio5, rsi14 }) => {
    const got = ashareDailyBasics(column(close), column(volume), column([]))
    near(got.momentum5, momentum5, 1e-12)
    near(got.momentum20, momentum20, 1e-12)
    near(got.volumeRatio5, volumeRatio5, 1e-12)
    // TSP 从第一根就给 RSI；我们不到 15 根不给，之后逐根对上。
    expect(got.rsi14.slice(0, 14).every(Number.isNaN)).toBe(true)
    near(got.rsi14, rsi14, 1e-9, 14)
  })
})

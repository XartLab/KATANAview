// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { momentumSeries, rsiSeries, volumeRatioSeries } from './daily-basics'
import vectors from './daily-basics.vectors.json'

// 容差：涨幅与量比是小数，连乘与 polars 的「收 ÷ N 天前收 − 1」在 float64 下差在约 20 次乘除的舍入（每次 ≤ 2.2e-16 相对误差），取 1e-12 绝对误差；
// RSI 在 0–100 上，递推与 polars ewm_mean 同式，取 1e-9 绝对误差（TSP 写库前四舍五入到两位，远比它粗）。
const near = (actual: (number | null)[], expected: (number | null)[], tolerance: number) => {
  expect(actual.length).toBe(expected.length)
  actual.forEach((value, at) => {
    const want = expected[at]
    if (value === null || want === null) expect([at, value]).toEqual([at, want])
    else expect(Math.abs(value - want), `第 ${at} 根：${value} 对 ${want}`).toBeLessThanOrEqual(tolerance)
  })
}

describe('日线基础读数：TSP ee36b0f compute_indicators 金样例', () => {
  it.each(vectors.cases)('$name', ({ close, volume, momentum5, momentum20, volumeRatio5, rsi14 }) => {
    near(momentumSeries(close, 5), momentum5, 1e-12)
    near(momentumSeries(close, 20), momentum20, 1e-12)
    near(volumeRatioSeries(volume), volumeRatio5, 1e-12)
    // TSP 从第一根就给 RSI；我们不到 15 根不给，之后逐根对上。
    const ours = rsiSeries(close)
    expect(ours.slice(0, 14).every((value) => value === null)).toBe(true)
    near(ours.slice(14), rsi14.slice(14), 1e-9)
  })
})

describe('缺了不当 0', () => {
  it('窗口跨过没有行情的一天（null）时涨幅是 null，窗口过去了又有数', () => {
    const closes = [10, 10.5, null, 11, 11.2, 11.5, 12, 12.4, 12.1]
    const out = momentumSeries(closes, 5)
    expect(out.slice(0, 8)).toEqual([null, null, null, null, null, null, null, null])
    expect(out[8]).toBeCloseTo(12.1 / 11 - 1, 12)
  })

  it('给了交易所口径的前收：除权那天按参考价算，不算成大跌', () => {
    // 前收 20，第 2 根除权（参考价 10），收 10.5：两天合起来是 +5%，不是 −47.5%。
    expect(momentumSeries([20, 20, 10.5], 2, [null, 20, 10])[2]).toBeCloseTo(0.05, 12)
    expect(momentumSeries([20, 20, 10.5], 2)[2]).toBeCloseTo(-0.475, 12)
  })

  it('当天量是 0（停牌）、前 5 天均量是 0、前 5 天缺一天时量比是 null', () => {
    expect(volumeRatioSeries([1, 1, 1, 1, 1, 0])[5]).toBeNull()
    expect(volumeRatioSeries([0, 0, 0, 0, 0, 3])[5]).toBeNull()
    expect(volumeRatioSeries([1, null, 1, 1, 1, 3])[5]).toBeNull()
    expect(volumeRatioSeries([1, 2, 3, 4, 5, 6])[5]).toBeCloseTo(2, 12)
  })

  it('RSI 遇到 null 重新起算，之后要再攒够 15 根', () => {
    const run = Array.from({ length: 20 }, (_, i) => 10 + (i % 3) * 0.1)
    const out = rsiSeries([...run, null, ...run])
    expect(out[19]).not.toBeNull()
    expect(out[20]).toBeNull()
    expect(out.slice(21, 35).every((value) => value === null)).toBe(true)
    expect(out[35]).toBeCloseTo(out[14] as number, 12)
  })

  it('除权前后同一走势的 RSI 一样：平滑状态跟着换到同一尺度（#2848 Codex 评审的例子）', () => {
    // 复权后的收盘按 10、10.5、11 循环 20 根。
    const adjusted = Array.from({ length: 20 }, (_, i) => [10, 10.5, 11][i % 3]!)
    const plain = rsiSeries(adjusted)[19] as number
    expect(plain).toBeCloseTo(51.0077, 4)
    // 同一走势：前 19 根价格是两倍（除权前），最后一根 10 送 10，交易所给的参考价是前一根的一半。
    const raw = adjusted.map((close, i) => (i < 19 ? close * 2 : close))
    const prev = raw.map((_, i) => (i === 19 ? adjusted[18]! : null))
    expect(rsiSeries(raw, 14, prev)[19]).toBeCloseTo(plain, 9)
  })

  it('价格不大于 0 当没有行情', () => {
    expect(momentumSeries([10, 0, 11], 1)).toEqual([null, null, null])
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { IndicatorsSync } from '@ixjb94/indicators'
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { computeStudy, studyDef } from './registry'
import { stochasticMomentum } from './stochastics'

const ta = new IndicatorsSync()
/** 最高 = 收盘 + 2，最低 = 收盘 − 1，区间永远不为 0。 */
const bars = (closes: number[]): Bar[] =>
  closes.map((close, index) => ({
    time: index * 60_000,
    open: close,
    high: close + 2,
    low: close - 1,
    close,
    volume: 1,
  }))
const plot = (id: string, key: string, data: Bar[], inputs = {}) =>
  computeStudy(studyDef(id)!, data, inputs).plots.find((item) => item.key === key)!.values
/** 固定的伪随机价格，不依赖 Math.random。 */
const wave = (length: number) => Array.from({ length }, (_, i) => 100 + 6 * Math.sin(i * 0.7) + 3 * Math.cos(i * 1.9))
const cols = (data: Bar[]) => [data.map((b) => b.high), data.map((b) => b.low), data.map((b) => b.close)] as const
/** 库的输出比输入短，对齐到末尾。 */
const tail = (values: readonly (number | null)[], count: number) => values.slice(values.length - count)
const near = (actual: readonly (number | null)[], expected: readonly (number | null)[]) => {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((value, index) => {
    if (value === null) expect(actual[index], `#${index}`).toBeNull()
    else expect(actual[index], `#${index}`).toBeCloseTo(value, 6)
  })
}
// 手算用的 5 根：收盘 10 12 11 15 14。周期 2 的原始 %K 是 [空, 60, 25, 500/7, 25]。
const five = bars([10, 12, 11, 15, 14])

describe('随机类', () => {
  it('8 行对齐表对应的指标都进了注册表，都在副图', () => {
    for (const id of [
      'kd-fast',
      'kd-slow',
      'kdj',
      'double-stochastic',
      'double-stochastic-bressert',
      'stochastic-dinapoli',
      'stochastic-percentile',
      'stochastic-momentum',
    ]) {
      expect(studyDef(id), id).toBeDefined()
      expect(studyDef(id)!.overlay, id).toBe(false)
    }
  })

  it('默认参数照 ATAS：KD / KDJ / DiNapoli 10·10(·10)，双随机 10·10(·10)，百分位 10·10，SMI 10·10·15', () => {
    const defaults = (id: string) => Object.fromEntries(studyDef(id)!.inputs.map((input) => [input.key, input.default]))
    expect(defaults('kd-fast')).toMatchObject({ k: 10, d: 10 })
    expect(defaults('kd-slow')).toMatchObject({ k: 10, d: 10, slow: 10 })
    expect(defaults('kdj')).toMatchObject({ k: 10, d: 10, slow: 10 })
    expect(defaults('stochastic-dinapoli')).toMatchObject({ k: 10, d: 10, slow: 10 })
    expect(defaults('double-stochastic')).toMatchObject({ length: 10, smoothing: 10 })
    expect(defaults('double-stochastic-bressert')).toMatchObject({ length: 10, smoothing: 10, smooth: 10 })
    expect(defaults('stochastic-percentile')).toMatchObject({ length: 10, smoothing: 10, source: 'close' })
    expect(defaults('stochastic-momentum')).toMatchObject({ k: 10, d: 10, ema: 15 })
  })

  it('快速 KD：逐点等于 @ixjb94/indicators 的 stoch(k, 1, d)', () => {
    const data = bars(wave(80))
    const [k, d] = ta.stoch(...cols(data), 10, 1, 10)
    const inputs = { k: 10, d: 10 }
    near(tail(plot('kd-fast', 'k', data, inputs), k.length), k)
    near(tail(plot('kd-fast', 'd', data, inputs), d.length), d)
    expect(plot('kd-fast', 'd', data, inputs).filter((value) => value !== null)).toHaveLength(d.length)
  })

  it('快速 KD：区间为 0 时 %K 取 100（ATAS）', () => {
    const flat = Array.from({ length: 5 }, (_, i) => ({ time: i, open: 7, high: 7, low: 7, close: 7, volume: 1 }))
    expect(plot('kd-fast', 'k', flat, { k: 3, d: 2 })).toEqual([null, null, 100, 100, 100])
  })

  it('慢速 KD：逐点等于 stoch(k, d, slow)（K = SMA(快 K, d)，D = SMA(快 D, slow)）', () => {
    const data = bars(wave(90))
    const [k, d] = ta.stoch(...cols(data), 9, 4, 6)
    const inputs = { k: 9, d: 4, slow: 6 }
    near(tail(plot('kd-slow', 'k', data, inputs), k.length), k)
    near(tail(plot('kd-slow', 'd', data, inputs), d.length), d)
  })

  it('KDJ：K、D 等于慢速 KD，J = 3K − 2D', () => {
    const data = bars(wave(90))
    const [k, d] = ta.stoch(...cols(data), 9, 3, 3)
    const inputs = { k: 9, d: 3, slow: 3 }
    near(tail(plot('kdj', 'k', data, inputs), k.length), k)
    near(tail(plot('kdj', 'd', data, inputs), d.length), d)
    near(
      tail(plot('kdj', 'j', data, inputs), d.length),
      d.map((value, index) => 3 * k[index] - 2 * value),
    )
  })

  it('双随机：手算（周期 2、EMA 3）', () => {
    // EMA(3) 系数 0.5：[空, 60, 42.5, 56.96, 40.98]；对它再取周期 2 的随机：42.5 最低 → 0，56.96 最高 → 100，40.98 最低 → 0；
    // 再 EMA(3)：0, 50, 25。
    near(plot('double-stochastic', 'ds', five, { length: 2, smoothing: 3 }), [null, null, 0, 50, 25])
  })

  it('布氏双随机：双随机再做一次 EMA', () => {
    // 周期 2、EMA 1（不平滑）时双随机是 [空, 空, 0, 100, 0]，再 EMA(3)：0, 50, 25。
    near(plot('double-stochastic-bressert', 'dss', five, { length: 2, smoothing: 1, smooth: 3 }), [
      null,
      null,
      0,
      50,
      25,
    ])
  })

  it('迪纳波利：快线 = EMA(原始 %K, d)，慢线 = 上一根慢速 KD 的 D + (快 D − 它)/slow（手算）', () => {
    const inputs = { k: 2, d: 2, slow: 2 }
    // EMA(2) 系数 2/3：60 → 110/3 → 3770/63 → 6920/189。
    near(plot('stochastic-dinapoli', 'fast', five, inputs), [null, 60, 110 / 3, 3770 / 63, 6920 / 189])
    // 快 D = SMA(K, 2) = [空, 空, 42.5, 48.214, 48.214]；慢速 KD 的 D = SMA(快 D, 2) = [空, 空, 空, 45.357, 48.214]；
    // 第 4 根：45.357 + (48.214 − 45.357)/2 = 46.786。
    const fastD = (25 + 500 / 7) / 2
    const slowD3 = (42.5 + fastD) / 2
    near(plot('stochastic-dinapoli', 'slow', five, inputs), [null, null, null, null, slowD3 + (fastD - slowD3) / 2])
  })

  it('百分位随机：名次 ×100/(周期−1) 再 SMA（手算），并列取最低名次、最小 0.000001', () => {
    const data = bars([3, 1, 2, 5, 4])
    // 周期 3：[3,1,2] 里 2 排第 1 → 50；[1,2,5] 里 5 排第 2 → 100；[2,5,4] 里 4 排第 1 → 50。
    near(plot('stochastic-percentile', 'percentile', data, { length: 3, smoothing: 1 }), [null, null, 50, 100, 50])
    near(plot('stochastic-percentile', 'percentile', data, { length: 3, smoothing: 2 }), [null, null, null, 75, 75])
    expect(plot('stochastic-percentile', 'percentile', bars([2, 2, 2]), { length: 3, smoothing: 1 })[2]).toBe(0.000001)
  })

  it('SMI：平滑前逐点等于 @ixjb94/indicators 的 smi(k, d, d)，再做 EMA', () => {
    const data = bars(wave(80))
    const expected = ta.smi(...cols(data), 10, 10, 10)
    const raw = stochasticMomentum(data, 10, 10)
    near(tail(raw, expected.length), expected)
    expect(raw.filter((value) => value !== null)).toHaveLength(expected.length)
    // 最后的 EMA(15) 从第一个值起算，系数 2/16。
    let smoothed = expected[0]
    for (const value of expected.slice(1)) smoothed += (value - smoothed) * (2 / 16)
    const values = plot('stochastic-momentum', 'smi', data, { k: 10, d: 10, ema: 15 })
    expect(values[values.length - 1]).toBeCloseTo(smoothed, 6)
  })
})

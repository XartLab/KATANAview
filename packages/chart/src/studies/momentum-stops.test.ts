// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { chandelierExit, linearRegressionChannel, pmo } from './momentum-stops'
import { computeStudy, resolveInputs, studyDef } from './registry'

/** 最高 = 收盘 + 2，最低 = 收盘 − 1。 */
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

describe('TradingView 内置指标页里补上的 5 个', () => {
  it('都进了注册表，默认参数照页面（页面没写默认值的取经典值）', () => {
    expect(resolveInputs(studyDef('kama')!, {})).toEqual({ source: 'close', length: 10, fast: 2, slow: 30 })
    expect(resolveInputs(studyDef('smi')!, {})).toEqual({ k: 10, d: 3, ema: 3 })
    expect(resolveInputs(studyDef('chandelier-exit')!, {})).toEqual({ length: 22, atrLength: 22, multiplier: 3 })
    expect(resolveInputs(studyDef('pmo')!, {})).toEqual({ source: 'close', length1: 35, length2: 20, signal: 10 })
    expect(resolveInputs(studyDef('linear-regression')!, {})).toMatchObject({
      count: 100,
      upperDeviation: 2,
      lowerDeviation: 2,
      useUpper: true,
      useLower: true,
    })
  })

  it('KAMA：效率比为 1 时系数 (快 SC)²，种子是前一根价格（手算 11.4444、12.1358）', () => {
    const values = plot('kama', 'kama', bars([10, 11, 12, 13]), { length: 2, fast: 2, slow: 30 })
    expect(values.slice(0, 2)).toEqual([null, null])
    expect(values[2]).toBeCloseTo(11 + 4 / 9, 9)
    expect(values[3]).toBeCloseTo(11 + 4 / 9 + (4 / 9) * (13 - 11 - 4 / 9), 9)
  })

  it('SMI：长度都取 1 时每根是 200 × (−0.5) / 3，EMA 线跟着它', () => {
    const data = bars([10, 12, 11, 15])
    const inputs = { k: 1, d: 1, ema: 1 }
    for (const value of plot('smi', 'smi', data, inputs)) expect(value).toBeCloseTo(-100 / 3, 9)
    for (const value of plot('smi', 'signal', data, inputs)) expect(value).toBeCloseTo(-100 / 3, 9)
    expect(plot('smi', 'smi', data, { k: 3, d: 1, ema: 1 }).slice(0, 2)).toEqual([null, null])
  })

  it('吊灯止损：周期 2 时，TR 3、4、3 → ATR 3.5、3.25，离场线 = 极值 ∓ ATR（手算）', () => {
    const { long, short } = chandelierExit(bars([10, 12, 11]), 2, 2, 1)
    expect(long[0]).toBeNull()
    expect(short[0]).toBeNull()
    expect(long[1]).toBeCloseTo(14 - 3.5, 9)
    expect(short[1]).toBeCloseTo(9 + 3.5, 9)
    expect(long[2]).toBeCloseTo(14 - 3.25, 9)
    expect(short[2]).toBeCloseTo(10 + 3.25, 9)
    expect(
      plot('chandelier-exit', 'long', bars([10, 12, 11]), { length: 2, atrLength: 2, multiplier: 1 })[2],
    ).toBeCloseTo(10.75, 9)
  })

  it('PMO：平滑系数 2/长度；长度 2 时系数是 1，PMO = 10 × ROC（手算）', () => {
    const flat = pmo([100, 110, 99], 2, 2, 1)
    expect(flat.pmo[0]).toBeNull()
    expect(flat.pmo[1]).toBeCloseTo(100, 9)
    expect(flat.pmo[2]).toBeCloseTo(-100, 9)
    expect(flat.signal[2]).toBeCloseTo(-100, 9)
    // 长度 3 与 4：ROC 10、−10 → 第一层 10、−10/3 → ×10 → 第二层 100、33.333
    const smooth = pmo([100, 110, 99], 3, 4, 1)
    expect(smooth.pmo[1]).toBeCloseTo(100, 9)
    expect(smooth.pmo[2]).toBeCloseTo(100 / 3, 9)
  })

  it('线性回归通道：只在最近 count 根上有值，直线与残差标准差对得上手算（斜率 0.8、截距 1.3、σ√0.45）', () => {
    const result = linearRegressionChannel([9, 1, 3, 2, 4], 4, 2, 1)
    expect(result.middle[0]).toBeNull()
    expect(result.middle.slice(1).map((value) => Number(value!.toFixed(6)))).toEqual([1.3, 2.1, 2.9, 3.7])
    const sigma = Math.sqrt(0.45)
    expect(result.upper[4]).toBeCloseTo(3.7 + 2 * sigma, 9)
    expect(result.lower[4]).toBeCloseTo(3.7 - sigma, 9)
    expect(linearRegressionChannel([1, 2, 3, 4], 100, 2, 2).middle).toEqual([1, 2, 3, 4])
    const hidden = plot('linear-regression', 'upper', bars([1, 3, 2, 4]), { count: 4, useUpper: false })
    expect(hidden.every((value) => value === null)).toBe(true)
  })
})

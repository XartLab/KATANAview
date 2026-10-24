// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { computeStudy, studyDef } from './registry'
import {
  adaptiveRsi,
  blockMa,
  ema,
  kaufman,
  movingMedian,
  sineWeighted,
  skipZerosSma,
  sma,
  t3,
  trima,
  zlema,
} from './moving-averages'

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

describe('均线家族', () => {
  it('15 行对齐表对应的指标都进了注册表', () => {
    for (const id of [
      'ama',
      'adaptive-rsi-ma',
      'bill-williams-ma',
      'block-ma',
      'gmma',
      'moving-median',
      'skip-zeros-sma',
      'sine-wave-wma',
      't3',
      'triangular-ma',
      'zlema',
      'ma-channel',
      'ma-hamming',
      'ma-multiple',
    ])
      expect(studyDef(id), id).toBeDefined()
  })

  it('三角均线：[1..5] 长度 3 是 SMA(2) 的 SMA(2)，手算 [., ., 2, 3, 4]', () => {
    expect(trima([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4])
    // 偶数长度 4：SMA(2) 再 SMA(3)，第一个值在第 4 根
    expect(trima([1, 2, 3, 4, 5, 6], 4)).toEqual([null, null, null, 2.5, 3.5, 4.5])
  })

  it('零滞后 EMA：一路上涨时领先同长度 EMA', () => {
    const ramp = Array.from({ length: 40 }, (_, i) => 100 + i)
    expect(zlema(ramp, 11).at(-1)!).toBeGreaterThan(ema(ramp, 11).at(-1)!)
    // 常数序列不变
    expect(zlema(new Array(20).fill(5), 7).at(-1)).toBeCloseTo(5)
  })

  it('T3：常数序列等于常数；体积因子 0 时退化成 EMA 的三次叠加（e3）', () => {
    expect(t3(new Array(60).fill(7), 5, 0.7).at(-1)).toBeCloseTo(7)
    const data = Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i) * 5)
    const e3 = ema(ema(ema(data, 5), 5), 5)
    expect(t3(data, 5, 0).at(-1)).toBeCloseTo(e3.at(-1)!)
  })

  it('Kaufman AMA：单边行情里贴着价格，来回震荡里几乎不动', () => {
    const ramp = Array.from({ length: 60 }, (_, i) => 100 + i)
    expect(ramp.at(-1)! - kaufman(ramp, 10, 2, 30).at(-1)!).toBeLessThan(2)
    const zig = Array.from({ length: 60 }, (_, i) => 100 + (i % 2))
    const values = kaufman(zig, 10, 2, 30)
    expect(Math.abs(values.at(-1)! - 100.5)).toBeLessThan(0.6)
  })

  it('自适应 RSI 均线：一路上涨时 RSI = 100，系数 1，等于价格', () => {
    const ramp = Array.from({ length: 40 }, (_, i) => 100 + i)
    expect(adaptiveRsi(ramp, 14, 30).at(-1)).toBeCloseTo(ramp.at(-1)!)
  })

  it('分块均线：每块内是到目前为止的均值，换块重新起算', () => {
    expect(blockMa([2, 4, 6, 10, 20, 30], 3)).toEqual([2, 3, 4, 10, 15, 20])
  })

  it('移动中位数：奇偶窗口，一个离群值不拉动它', () => {
    expect(movingMedian([1, 100, 3, 2, 4], 3)).toEqual([null, null, 3, 3, 3])
    expect(movingMedian([1, 2, 3, 10], 4)).toEqual([null, null, null, 2.5])
  })

  it('跳零 SMA：窗口里的 0 不算进平均', () => {
    expect(skipZerosSma([0, 4, 0, 8], 2)).toEqual([null, 4, 4, 8])
    expect(skipZerosSma([0, 0], 2)).toEqual([null, null])
    expect(sma([1, 2, 3], 2)).toEqual([null, 1.5, 2.5])
  })

  it('正弦加权：权重中间大，窗口 [0,10,0] 的权重 sin(π/4), 1, sin(π/4)', () => {
    const w = Math.SQRT1_2
    expect(sineWeighted([0, 10, 0], 3)[2]).toBeCloseTo(10 / (2 * w + 1))
  })

  it('汉明窗均线：权重 0.54−0.46cos，长度 3 是 [0.08, 1, 0.08]', () => {
    const values = plot('ma-hamming', 'ma-hamming', bars([0, 10, 0]), { length: 3 })
    expect(values[2]).toBeCloseTo(10 / 1.16)
  })

  it('鳄鱼线：三条线各带位移，嘴唇最快', () => {
    const output = computeStudy(studyDef('bill-williams-ma')!, bars(Array.from({ length: 40 }, (_, i) => 100 + i)))
    expect(output.plots.map((item) => item.offset)).toEqual([8, 5, 3])
    const [jaw, , lips] = output.plots.map((item) => item.values.at(-1)!)
    expect(lips).toBeGreaterThan(jaw)
  })

  it('顾比均线组：12 条线，短期都比长期更贴近一路上涨的价格', () => {
    const output = computeStudy(studyDef('gmma')!, bars(Array.from({ length: 120 }, (_, i) => 100 + i)))
    expect(output.plots).toHaveLength(12)
    expect(output.plots[0].values.at(-1)!).toBeGreaterThan(output.plots[11].values.at(-1)!)
  })

  it('均线通道：上轨是最高价均线，下轨是最低价均线，中间是来源均线', () => {
    const data = bars([10, 12, 14, 16])
    const get = (key: string) => plot('ma-channel', key, data, { length: 2 }).at(-1)!
    expect(get('upper')).toBe(17) // (16 + 18)/2
    expect(get('lower')).toBe(14) // (13 + 15)/2
    expect(get('basis')).toBe(15)
  })

  it('多重均线：三条线，长度各自生效', () => {
    const data = bars(Array.from({ length: 10 }, (_, i) => i))
    const output = computeStudy(studyDef('ma-multiple')!, data, { length1: 2, length2: 4, length3: 8 })
    expect(output.plots.map((item) => item.values.at(-1))).toEqual([8.5, 7.5, 5.5])
  })
})

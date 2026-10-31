// SPDX-License-Identifier: AGPL-3.0-only
import { IndicatorsSync } from '@ixjb94/indicators'
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import {
  adaptiveRsi,
  blockBox,
  ema,
  kaufman,
  movingMedian,
  sineWeighted,
  skipZerosSma,
  smma,
  t3,
  trima,
  zlema,
} from './moving-averages'
import { computeStudy, studyDef } from './registry'

const ta = new IndicatorsSync()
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
/** 库的输出比输入短，对齐到末尾。 */
const tail = (values: readonly (number | null)[], count: number) => values.slice(values.length - count)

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

  it('AMA：快 2 慢 30 时逐点等于 @ixjb94/indicators 的 kama', () => {
    const data = wave(80)
    // 库的第一个点是种子（第 10 根的价格），从第二个点起对
    const library = ta.kama(data, 10).slice(1)
    const mine = tail(kaufman(data, 10, 2, 30), library.length)
    mine.forEach((value, index) => expect(value).toBeCloseTo(library[index], 9))
  })

  it('AMA：默认参数是 ATAS 的 15 / 3 / 20，第 15 根起有值', () => {
    const values = plot('ama', 'ama', bars(wave(40)))
    expect(values.findIndex((value) => value !== null)).toBe(15)
  })

  it('三角均线：偶数长度逐点等于 @ixjb94/indicators 的 trima；奇数长度手算（库的奇数长度结果落在价格范围之外，不对）', () => {
    const data = wave(60)
    for (const length of [10, 12]) {
      const library = ta.trima(data, length)
      tail(trima(data, length), library.length).forEach((value, index) => expect(value).toBeCloseTo(library[index], 9))
    }
    expect(trima([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4])
    expect(trima([1, 2, 3, 4, 5, 6, 7], 5)).toEqual([null, null, null, null, 3, 4, 5])
  })

  it('零滞后 EMA：照 ATAS 的 2·v − src[i−lag] 再 EMA，周期 3 的滞后是 1，手算 [10, 12, 11, 15]', () => {
    // 去滞后价 [10, 14, 10, 19]，EMA(3) 系数 0.5
    expect(zlema([10, 12, 11, 15], 3)).toEqual([10, 12, 11, 15])
    // 周期 10 的滞后是 ceil(9/2) = 5，不是 4
    const ramp = Array.from({ length: 30 }, (_, i) => 100 + i)
    expect(zlema(ramp, 10).at(-1)).toBeCloseTo(ramp.at(-1)!, 0)
  })

  it('T3：体积因子 0 是 EMA 三次叠加；因子 1 的系数是 −1、6、−12、8', () => {
    const data = wave(60)
    const e = (k: number) => {
      let layer = ema(data, 4)
      for (let i = 1; i < k; i++) layer = ema(layer, 4)
      return layer.at(-1)!
    }
    expect(t3(data, 4, 0).at(-1)).toBeCloseTo(e(3), 9)
    expect(t3(data, 4, 1).at(-1)).toBeCloseTo(-e(6) + 6 * e(5) - 12 * e(4) + 8 * e(3), 9)
    expect(t3(new Array(60).fill(7), 5, 0.7).at(-1)).toBeCloseTo(7)
  })

  it('自适应 RSI 均线：周期 2、不平滑时手算 [10, 11, 13, 12.9, 13.2808]', () => {
    // RSI(2) 在第 2、3、4 根是 100、60、84.6154；系数 = |RSI/100 − 0.5|；前 3 根取价格
    const values = adaptiveRsi([10, 11, 13, 12, 14], 2, 0, 0, 0.5)
    expect(values.slice(0, 3)).toEqual([10, 11, 13])
    expect(values[3]).toBeCloseTo(12.9, 9)
    expect(values[4]).toBeCloseTo(13.28076923, 7)
  })

  it('比尔威廉斯均线：单线 SMMA，r = (1 − 1/n)·上一根 + 价格/n，第一根取价格，[10, 15, 22.5]', () => {
    expect(smma([10, 20, 30], 2)).toEqual([10, 15, 22.5])
    const output = computeStudy(studyDef('bill-williams-ma')!, bars([10, 20, 30]), { length: 2 })
    expect(output.plots).toHaveLength(1)
    expect(output.plots[0].values).toEqual([10, 15, 22.5])
  })

  it('分块均线：按 ATR 定箱，破顶抬箱、破底压箱、其余不动，手算 mid1 [., 10.5, 9.75, 11, 11]', () => {
    const rows: [number, number, number][] = [
      [10, 10, 10],
      [12, 9, 11],
      [11.5, 8, 9],
      [13, 10, 12],
      [12, 10, 11],
    ]
    const data: Bar[] = rows.map(([high, low, close], index) => ({
      time: index * 60_000,
      open: close,
      high,
      low,
      close,
      volume: 1,
    }))
    // ATR 周期 1：ATR 就是真实波幅 0、3、3.5、4、2
    const one = blockBox(data, 1, 1)
    expect(one.top).toEqual([null, 12, 11.5, 13, 13])
    expect(one.bottom).toEqual([null, 9, 8, 9, 9])
    expect(one.mid).toEqual([null, 10.5, 9.75, 11, 11])
    const two = blockBox(data, 1, 2)
    expect(two.mid.slice(1, 3)).toEqual([9, 9])
    expect(two.bottom[3]).toBe(5)
    const output = computeStudy(studyDef('block-ma')!, data, { period: 1, multiplier1: 1, multiplier2: 2 })
    expect(output.plots.map((item) => item.key)).toEqual(['mid1', 'mid2'])
    expect(output.plots[0].values).toEqual(one.mid)
  })

  it('移动中位数：照 ATAS 的下标取法，窗口 period+1 根，开头输出部分值', () => {
    expect(movingMedian([5, 1, 9, 3, 7], 2)).toEqual([5, 3, 3, 2, 5])
    expect(movingMedian([5, 1, 9, 3, 7], 3)).toEqual([5, 3, 5, 3, 3])
  })

  it('跳零 SMA：窗口 period+1 根里非零值的平均，开头输出部分值，全 0 为空', () => {
    expect(skipZerosSma([0, 4, 0, 8], 2)).toEqual([null, 4, 4, 6])
  })

  it('正弦加权：固定 5 根、权重 sin(iπ/6)、不含当根；前 5 根是价格本身', () => {
    const values = sineWeighted([0, 0, 0, 0, 10, 0])
    expect(values.slice(0, 5)).toEqual([0, 0, 0, 0, 10])
    expect(values[5]).toBeCloseTo((0.5 * 10) / (1 + 2 * 0.5 + 2 * Math.sin(Math.PI / 3)), 9)
  })

  it('汉明窗均线：权重 0.54−0.46cos，长度 3 是 [0.08, 1, 0.08]', () => {
    const values = plot('ma-hamming', 'ma-hamming', bars([0, 10, 0]), { length: 3 })
    expect(values[2]).toBeCloseTo(10 / 1.16)
  })

  it('顾比均线组：默认周期照 ATAS（3 5 7 10 12 15 / 30 35 40 45 50 60）；EMA(1) 是价格，EMA(2) 手算', () => {
    const data = bars([10, 12, 14])
    const output = computeStudy(studyDef('gmma')!, data, { short1: 1, long1: 2 })
    expect(output.plots).toHaveLength(12)
    expect(output.plots.map((item) => item.title)).toEqual([
      'Short 1',
      ...[5, 7, 10, 12, 15].map((value) => `Short ${value}`),
      'Long 2',
      ...[35, 40, 45, 50, 60].map((value) => `Long ${value}`),
    ])
    expect(output.plots[0].values).toEqual([10, 12, 14])
    // EMA(2)：系数 2/3，10 → 11.3333 → 13.1111
    expect(output.plots[6].values[2]).toBeCloseTo(13.1111111, 6)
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

  it('线色不用 K 线涨跌色，通道与多重均线不共用同一个色', () => {
    const colors = (id: string) => computeStudy(studyDef(id)!, bars(wave(150))).plots.map((item) => item.color)
    const all = ['gmma', 'ma-channel', 'ma-multiple', 'ama', 'block-ma'].flatMap(colors)
    expect(all).not.toContain('#5bd36b')
    expect(all).not.toContain('#ff5a5a')
    expect(colors('ma-channel').filter((color) => colors('ma-multiple').includes(color))).toEqual([])
  })
})

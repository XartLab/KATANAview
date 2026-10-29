// SPDX-License-Identifier: AGPL-3.0-only
import { IndicatorsSync } from '@ixjb94/indicators'
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { movingAverage, stdev, type MaType } from './moving-averages'
import { computeStudy, studyDef } from './registry'

// 均线类型（#674）：每种均线在固定序列上的值，全是手算的（过程写在注释里），不拿实现自己对自己。

const VALUES = [2, 4, 3, 5, 8, 6]
const VOLUMES = [1, 3, 2, 1, 4, 2]
const N = null

const EXPECTED: Record<MaType, [number, (number | null)[]]> = {
  // 窗口平均
  sma: [3, [N, N, 3, 4, 16 / 3, 19 / 3]],
  // α = 2/(3+1) = 0.5，从第一个值起算：2、3、3、4、6、6
  ema: [3, [2, 3, 3, 4, 6, 6]],
  // 种子是前 3 个的平均 3，之后 (prev·2 + v)/3
  rma: [3, [N, N, 3, 11 / 3, 46 / 9, 146 / 27]],
  // 权重 1、2、3，除以 6
  wma: [3, [N, N, 19 / 6, 25 / 6, 37 / 6, 39 / 6]],
  // Σ(v·量) / Σ量：(2+12+6)/6、(12+6+5)/6、(6+5+32)/7、(5+32+12)/7
  vwma: [3, [N, N, 20 / 6, 23 / 6, 43 / 7, 7]],
  // n = 4：wma2 = 10/3、10/3、13/3、7、20/3；wma4 = 3.9、5.7、6.1；2·wma2 − wma4 = 143/30、8.3、217/30；再 wma2
  hma: [4, [N, N, N, N, 641 / 90, 683 / 90]],
  // e1 = 2、3、3、4、6、6；e2 = 2、2.5、2.75、3.375、4.6875、5.34375；2·e1 − e2
  dema: [3, [2, 3.5, 3.25, 4.625, 7.3125, 6.65625]],
  // e3 = 2、2.25、2.5、2.9375、3.8125、4.578125；3·e1 − 3·e2 + e3
  tema: [3, [2, 3.75, 3.25, 4.8125, 7.75, 6.546875]],
  // 窗口 [2,4,3] 斜率 0.5、均值 3 → 3.5；[4,3,5] → 4.5；[3,5,8] 斜率 2.5、均值 16/3 → 47/6；[5,8,6] → 41/6
  lsma: [3, [N, N, 3.5, 4.5, 47 / 6, 41 / 6]],
}

const close = (actual: (number | null)[], expected: (number | null)[]) => {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((value, index) => {
    if (value === null) expect(actual[index], `第 ${index} 根`).toBeNull()
    else expect(actual[index], `第 ${index} 根`).toBeCloseTo(value, 10)
  })
}

const bars = (closes: readonly number[], volumes: readonly number[] = closes.map(() => 1)): Bar[] =>
  closes.map((value, index) => ({
    time: index * 60_000,
    open: value,
    high: value + 1 + (index % 3),
    low: value - 1 - (index % 2),
    close: value,
    volume: volumes[index],
  }))
const wave = (length: number) => Array.from({ length }, (_, i) => 100 + 6 * Math.sin(i * 0.7) + 3 * Math.cos(i * 1.9))
const plot = (id: string, key: string, data: Bar[], inputs = {}) =>
  computeStudy(studyDef(id)!, data, inputs).plots.find((item) => item.key === key)?.values

describe('均线类型', () => {
  for (const [type, [length, expected]] of Object.entries(EXPECTED))
    it(`${type}：固定序列上的手算值`, () => close(movingAverage(type, VALUES, length, VOLUMES), expected))

  it('开头的空值跳过：RMA 的种子取第一个有值之后的前 length 个', () => {
    close(movingAverage('rma', [N, N, ...VALUES], 3, [0, 0, ...VOLUMES]), [N, N, ...EXPECTED.rma[1]])
  })

  it('不认识的类型按 SMA；总体标准差', () => {
    close(movingAverage('nope', VALUES, 3, VOLUMES), EXPECTED.sma[1])
    // [2,4,3]：均值 3，方差 (1+1+0)/3
    expect(stdev(VALUES, 3)[2]).toBeCloseTo(Math.sqrt(2 / 3), 12)
  })
})

describe('读均线类型的指标', () => {
  const data = bars(
    wave(80),
    wave(80).map((_, index) => 1 + (index % 5)),
  )

  it('布林带：中轨跟着均线类型走，上下轨 = 中轨 ± 倍数 × 总体标准差；位移平移三条线', () => {
    const closes = data.map((bar) => bar.close)
    for (const type of ['sma', 'ema', 'rma', 'wma', 'vwma']) {
      const basis = movingAverage(
        type,
        closes,
        20,
        data.map((bar) => bar.volume),
      )
      close(plot('bollinger', 'basis', data, { type })!, basis)
      const dev = stdev(closes, 20)
      close(
        plot('bollinger', 'upper', data, { type, mult: 2.5 })!,
        basis.map((value, index) => (value === null || dev[index] === null ? null : value + 2.5 * dev[index]!)),
      )
    }
    expect(plot('bollinger', 'basis', data, { type: 'wma' })!.at(-1)).not.toBeCloseTo(
      plot('bollinger', 'basis', data)!.at(-1)!,
      3,
    )
    const shifted = computeStudy(studyDef('bollinger')!, data, { offset: 5 })
    expect(shifted.plots.map((item) => item.offset)).toEqual([5, 5, 5])
  })

  it('MACD：振荡线、信号线的均线类型可选 SMA', () => {
    const closes = data.map((bar) => bar.close)
    const fast = movingAverage('sma', closes, 12, [])
    const slow = movingAverage('sma', closes, 26, [])
    const macd = fast.map((value, index) => (value === null || slow[index] === null ? null : value - slow[index]!))
    close(plot('macd', 'macd', data, { oscillatorType: 'sma' })!, macd)
    close(
      plot('macd', 'signal', data, { oscillatorType: 'sma', signalType: 'sma' })!,
      movingAverage('sma', macd, 9, []),
    )
  })

  it('RSI、CCI、SMA、EMA 的平滑：默认不画；选了类型画一条均线，选「SMA + 布林带」再加上下轨', () => {
    for (const [id, key] of [
      ['rsi', 'rsi'],
      ['cci', 'cci'],
      ['sma', 'sma'],
      ['ema', 'ema'],
    ]) {
      expect(plot(id, 'smoothing', data), id).toBeUndefined()
      const main = plot(id, key, data)!
      close(plot(id, 'smoothing', data, { smoothing: 'wma', smoothingLength: 5 })!, movingAverage('wma', main, 5, []))
      const output = computeStudy(studyDef(id)!, data, { smoothing: 'sma-bb', smoothingLength: 5, smoothingMult: 1 })
      const at = (name: string) => output.plots.find((item) => item.key === name)!.values.at(-1)!
      expect(at('smoothingUpper') - at('smoothing'), id).toBeCloseTo(stdev(main, 5).at(-1)!, 9)
      expect(at('smoothing') - at('smoothingLower'), id).toBeCloseTo(stdev(main, 5).at(-1)!, 9)
      expect(output.bands, id).toEqual([expect.objectContaining({ upper: 'smoothingUpper', lower: 'smoothingLower' })])
    }
  })

  it('EMA、SMA 的位移平移主线与平滑线', () => {
    const output = computeStudy(studyDef('ema')!, data, { offset: -3, smoothing: 'sma' })
    expect(output.plots.map((item) => item.offset)).toEqual([-3, -3])
  })

  it('CCI：来源默认 (高+低+收)/3，跟 @ixjb94/indicators 的 cci 逐点一样（库开头少输出一个周期）；来源可改', () => {
    const ta = new IndicatorsSync()
    const library = ta.cci(
      data.map((bar) => bar.high),
      data.map((bar) => bar.low),
      data.map((bar) => bar.close),
      20,
    )
    const mine = plot('cci', 'cci', data)!
    close(mine.slice(mine.length - library.length), library)
    expect(mine.findIndex((value) => value !== null)).toBe(19)
    expect(plot('cci', 'cci', data, { source: 'close' })!.at(-1)).not.toBeCloseTo(mine.at(-1)!, 3)
  })
})

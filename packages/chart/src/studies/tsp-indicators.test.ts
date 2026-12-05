// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { amplitude } from './amplitude'
import { averageCrosses, intradayAverage } from './average-cross'
import { source } from './moving-averages'
import { computeStudy, studyDef } from './registry'
import vectors from './tsp-indicators.vectors.json'
import { volumeRatio } from './volume-ratio'

// 振幅、量比、分时价穿越均价（#2719）对金样例。tsp-indicators.vectors.json 的柱是币安现货公开接口录下的 BTCUSDT 真实 K 线
// （1 日 K 2026-11-01..11-30、1 小时 K 2026-11-01..11-08 UTC，2026-12-06 录，来源写在 JSON 的 source 里），只在测试里用。
// 期望值由一次性 Python 脚本算出（不进仓库）：振幅与日 K 量比照 TSP backend/app/indicators/pipeline.py（MIT，51f0929）的 polars 表达式原样跑
// （amplitude 第 543–548 行、vol_ratio_5d 第 445–447 与 502–523 行，停牌先按 filter_halt_days 剔掉），分钟 K 的同时段量比与分时均价穿越
// 是同一口径的扩展，脚本按定义逐根累加。边界用例从录下的柱改出来：
// halted 把第 12 根换成停牌柱（开高低收 = 前收、量 0）；adjusted 前 15 根价格乘 0.9（前复权）；missingPrevClose 第 8 根收盘写成 0；
// minuteHaltedDay 第 3 天整天量为 0。金样例里非有限数（TSP 均量为 0 时的 inf / NaN）记成 null，跟我们的实现一致。

type Row = [number, number, number, number, number, number]
const toBars = (rows: readonly number[][]): Bar[] =>
  (rows as Row[]).map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }))

const close = (actual: readonly (number | null)[], expected: readonly (number | null)[]) => {
  expect(actual.length).toBe(expected.length)
  actual.forEach((value, index) => {
    const want = expected[index]
    if (want === null) expect(value, `第 ${index} 根`).toBeNull()
    else expect(value, `第 ${index} 根`).toBeCloseTo(want, 8)
  })
}

describe('振幅与量比对 TSP 金样例', () => {
  for (const item of vectors.cases) {
    it(`${item.name}：振幅`, () => close(amplitude(toBars(item.bars)), item.amplitude))
    it(`${item.name}：量比（${item.mode === 'daily' ? '日 K' : '分钟 K 同时段累计'}）`, () =>
      close(volumeRatio(toBars(item.bars)), item.volumeRatio))
  }

  it('边界：第一根没有昨收、前 5 日不够、停牌柱为空，停牌后一根的昨收是停牌前的收盘', () => {
    const daily = vectors.cases.find((item) => item.name === 'daily')!
    expect(daily.amplitude[0]).toBeNull()
    expect(daily.volumeRatio.slice(0, 5)).toEqual([null, null, null, null, null])
    expect(daily.volumeRatio[5]).not.toBeNull()
    const halted = vectors.cases.find((item) => item.name === 'halted')!
    const bars = toBars(halted.bars)
    expect(amplitude(bars)[12]).toBeNull()
    // 第 13 根的振幅 = (高 − 低) ÷ 第 11 根的收盘 × 100（跳过停牌的第 12 根）
    expect(amplitude(bars)[13]).toBeCloseTo(((bars[13].high - bars[13].low) / bars[11].close) * 100, 10)
    const missing = vectors.cases.find((item) => item.name === 'missingPrevClose')!
    expect(missing.amplitude[9]).toBeNull()
  })

  it('复权：除权那一根不会因为跳空多出大振幅（前复权后的序列跟未复权的同一根振幅相同）', () => {
    const raw = vectors.cases.find((item) => item.name === 'daily')!
    const adjusted = vectors.cases.find((item) => item.name === 'adjusted')!
    for (const index of [5, 10, 20]) expect(adjusted.amplitude[index]).toBeCloseTo(raw.amplitude[index]!, 8)
  })

  it('量比的天数可调：用 3 天时第 3 根就有值，等于这根量 ÷ 前 3 根均量', () => {
    const bars = toBars(vectors.cases[0].bars)
    const ratio = volumeRatio(bars, 3)
    expect(ratio[2]).toBeNull()
    expect(ratio[3]).toBeCloseTo(bars[3].volume / ((bars[0].volume + bars[1].volume + bars[2].volume) / 3), 10)
  })

  it('注册成副图指标：振幅的均线、量比的 1 倍参考线', () => {
    const bars = toBars(vectors.cases[0].bars)
    const amp = computeStudy(studyDef('amplitude')!, bars, { ma: 5 })
    expect(studyDef('amplitude')!.overlay).toBe(false)
    expect(amp.plots.map((plot) => plot.key)).toEqual(['amplitude', 'ma'])
    const vr = computeStudy(studyDef('volume-ratio')!, bars, {})
    expect(vr.levels).toEqual([expect.objectContaining({ value: 1 })])
    close(vr.plots[0].values, vectors.cases[0].volumeRatio)
  })
})

describe('成交量均线', () => {
  it('第二条均线默认关，设成 10 时画出 10 根的简单均线', () => {
    const bars = toBars(vectors.cases[0].bars)
    expect(computeStudy(studyDef('volume')!, bars, {}).plots.map((plot) => plot.key)).toEqual(['volume', 'ma'])
    const output = computeStudy(studyDef('volume')!, bars, { ma: 5, ma2: 10 })
    const ma2 = output.plots.find((plot) => plot.key === 'ma2')!.values
    expect(ma2[8]).toBeNull()
    expect(ma2[9]).toBeCloseTo(bars.slice(0, 10).reduce((sum, bar) => sum + bar.volume, 0) / 10, 6)
  })
})

describe('分时价穿越均价对金样例', () => {
  const bars = toBars(vectors.averageCross.bars)
  const average = intradayAverage(bars, source(bars, 'hlc3'))

  it('均价跟金样例逐根一致', () => close(average, vectors.averageCross.average))
  it('穿越的根与方向跟金样例一致', () => expect(averageCrosses(bars, average)).toEqual(vectors.averageCross.crosses))
  it('上下穿在同一天里交替出现，每天第一根不算', () => {
    const crosses = averageCrosses(bars, average)
    const day = (index: number) => Math.floor(bars[index].time / 86_400_000)
    for (let k = 1; k < crosses.length; k++)
      if (day(crosses[k].index) === day(crosses[k - 1].index)) expect(crosses[k].up).not.toBe(crosses[k - 1].up)
    for (const cross of crosses) expect(day(cross.index - 1)).toBe(day(cross.index))
  })
  it('注册成主图指标：上穿画在 K 线下方的向上箭头，下穿画在上方的向下箭头', () => {
    const output = computeStudy(studyDef('average-cross')!, bars, {})
    const shapes = output.marks!.shapes!
    expect(shapes.length).toBe(vectors.averageCross.crosses.length)
    const first = vectors.averageCross.crosses[0]
    expect(shapes[0]).toMatchObject({
      index: first.index,
      position: first.up ? 'below' : 'above',
      shape: first.up ? 'arrow-up' : 'arrow-down',
    })
    expect(computeStudy(studyDef('average-cross')!, bars, { line: false }).plots).toEqual([])
  })
  it('均价线在日界断开：每天第一根是新段，日 K 量比不断、分钟 K 量比也在日界断开', () => {
    const plot = computeStudy(studyDef('average-cross')!, bars, {}).plots[0]
    const starts = bars.flatMap((bar, index) =>
      index > 0 && Math.floor(bars[index - 1].time / 86_400_000) !== Math.floor(bar.time / 86_400_000) ? [index] : [],
    )
    // 1 小时 K 共 8 天，日界 7 个：第 24、48……168 根
    expect(starts).toEqual([24, 48, 72, 96, 120, 144, 168])
    expect(plot.breaks).toEqual(starts)
    expect(computeStudy(studyDef('volume-ratio')!, bars, {}).plots[0].breaks).toEqual(starts)
    expect(computeStudy(studyDef('volume-ratio')!, toBars(vectors.cases[0].bars), {}).plots[0].breaks).toBeUndefined()
  })
  it('箭头颜色跟图表的涨跌色走（A 股红涨绿跌）', () => {
    const output = computeStudy(
      studyDef('average-cross')!,
      bars,
      {},
      {
        tick: 0.01,
        visible: null,
        colors: { up: '#ff0000', down: '#00ff00' },
      },
    )
    const shapes = output.marks!.shapes!
    expect(new Set(shapes.filter((shape) => shape.shape === 'arrow-up').map((shape) => shape.color))).toEqual(
      new Set(['#ff0000']),
    )
    expect(new Set(shapes.filter((shape) => shape.shape === 'arrow-down').map((shape) => shape.color))).toEqual(
      new Set(['#00ff00']),
    )
  })
  it('日 K 一天一根，没有分时均价：不画线也不画箭头', () => {
    const daily = computeStudy(studyDef('average-cross')!, toBars(vectors.cases[0].bars), {})
    expect(daily.plots).toEqual([])
    expect(daily.marks?.shapes ?? []).toEqual([])
  })
})

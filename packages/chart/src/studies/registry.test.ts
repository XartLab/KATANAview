// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { ema, rma } from './moving-averages'
import { loadPineStudies } from './pine'
import { computeStudy, resolveInputs, STUDIES, studyDef } from './registry'

const DAY = 86_400_000
const bars = (closes: number[], step = 60_000): Bar[] =>
  closes.map((close, index) => ({
    time: index * step,
    open: close - 0.5,
    high: close + 1,
    low: close - 1,
    close,
    volume: 10 + index,
    buyVolume: 6,
  }))
const plot = (id: string, key: string, data: Bar[], inputs = {}) =>
  computeStudy(studyDef(id)!, data, inputs).plots.find((item) => item.key === key)!.values
const ramp = Array.from({ length: 60 }, (_, index) => 100 + index)

beforeAll(loadPineStudies)

describe('指标目录', () => {
  it('id 唯一，每个都有短名；输入都有默认值', () => {
    expect(new Set(STUDIES.map((study) => study.id)).size).toBe(STUDIES.length)
    for (const study of STUDIES)
      for (const input of study.inputs) expect(input.default, `${study.id}.${input.key}`).not.toBeUndefined()
  })

  it('每个指标输出都跟 K 线等长；数据不够一个周期时全是空值，不报错', () => {
    for (const study of STUDIES) {
      for (const data of [bars(ramp), bars([100, 101])]) {
        const output = computeStudy(study, data)
        for (const item of output.plots) expect(item.values, `${study.id}.${item.key}`).toHaveLength(data.length)
      }
    }
  })

  it('参数：缺的用默认，超范围夹回去，整数取整', () => {
    expect(resolveInputs(studyDef('sma')!, { length: 9999 })).toMatchObject({ length: 500, source: 'close' })
    expect(resolveInputs(studyDef('bollinger')!, { length: 12.6, mult: 0, type: 'hma' })).toEqual({
      length: 13,
      mult: 0.1,
      source: 'close',
      type: 'sma',
      offset: 0,
    })
  })
})

describe('水平线可改', () => {
  const levels = (id: string, inputs = {}) =>
    computeStudy(studyDef(id)!, bars(ramp), inputs).levels.map((item) => item.value)
  it('RSI、Stochastic、CCI、MFI 的超买超卖线与中线跟参数走，不给就是默认值', () => {
    expect(levels('rsi')).toEqual([70, 50, 30])
    expect(levels('rsi', { upper: 80, middle: 40, lower: 20 })).toEqual([80, 40, 20])
    expect(levels('stochastic', { upper: 90, lower: 10 })).toEqual([90, 10])
    expect(levels('cci')).toEqual([100, 0, -100])
    expect(levels('cci', { upper: 200, middle: 10, lower: -200 })).toEqual([200, 10, -200])
    expect(levels('mfi', { upper: 85, lower: 15 })).toEqual([85, 15])
  })
})

describe('算法', () => {
  it('SMA：前 length−1 根为空，之后是平均', () => {
    const values = plot('sma', 'sma', bars([1, 2, 3, 4, 5]), { length: 3 })
    expect(values).toEqual([null, null, 2, 3, 4])
  })

  it('EMA 以第一个值起算，RMA 以前 length 个的平均起算', () => {
    expect(ema([10, 20], 3)).toEqual([10, 15])
    expect(rma([1, 2, 3, 4], 3)).toEqual([null, null, 2, (2 * 2 + 4) / 3])
  })

  it('RSI：一路涨是 100，一路跌是 0', () => {
    expect(plot('rsi', 'rsi', bars(ramp)).at(-1)).toBeCloseTo(100)
    expect(plot('rsi', 'rsi', bars([...ramp].reverse())).at(-1)).toBeCloseTo(0)
  })

  it('MACD：柱 = MACD − 信号', () => {
    const output = computeStudy(studyDef('macd')!, bars(ramp.map((value, index) => value + Math.sin(index) * 3)))
    const [hist, macd, signal] = ['hist', 'macd', 'signal'].map(
      (key) => output.plots.find((item) => item.key === key)!.values,
    )
    expect(hist.at(-1)).toBeCloseTo(macd.at(-1)! - signal.at(-1)!)
  })

  it('布林中轨等于同长度 SMA，上下轨对称', () => {
    const data = bars(ramp.map((value, index) => value + (index % 3)))
    const output = computeStudy(studyDef('bollinger')!, data)
    const value = (key: string) => output.plots.find((item) => item.key === key)!.values.at(-1)!
    expect(value('basis')).toBeCloseTo(plot('sma', 'sma', data).at(-1)!)
    expect(value('upper') - value('basis')).toBeCloseTo(value('basis') - value('lower'))
  })

  it('ADX 在单边上涨里走高，+DI 大于 −DI', () => {
    const output = computeStudy(studyDef('adx')!, bars(ramp))
    const last = (key: string) => output.plots.find((item) => item.key === key)!.values.at(-1)!
    expect(last('plus')).toBeGreaterThan(last('minus'))
    expect(last('adx')).toBeGreaterThan(50)
  })

  it('VWAP 每天重置', () => {
    const data: Bar[] = [
      { time: 0, open: 10, high: 10, low: 10, close: 10, volume: 1 },
      { time: 60_000, open: 20, high: 20, low: 20, close: 20, volume: 1 },
      { time: DAY, open: 50, high: 50, low: 50, close: 50, volume: 1 },
    ]
    expect(plot('vwap-twap', 'vwap', data)).toEqual([10, 15, 50])
  })

  it('VWAP 按周重置从周一 00:00 UTC 起，按月重置从每月 1 日起', () => {
    const at = (iso: string, close: number): Bar => ({
      time: Date.parse(iso),
      open: close,
      high: close,
      low: close,
      close,
      volume: 1,
    })
    // 2026-10-25 是周日，10-26 是周一；10-31 → 11-01 跨月。
    const data = [
      at('2026-10-24T12:00:00Z', 10),
      at('2026-10-25T23:59:00Z', 20),
      at('2026-10-26T00:00:00Z', 40),
      at('2026-10-31T12:00:00Z', 60),
      at('2026-11-01T00:00:00Z', 100),
    ]
    expect(plot('vwap-twap', 'vwap', data, { anchor: 'day' })).toEqual([10, 20, 40, 60, 100])
    expect(plot('vwap-twap', 'vwap', data, { anchor: 'week' })).toEqual([10, 15, 40, 50, 200 / 3])
    expect(plot('vwap-twap', 'vwap', data, { anchor: 'month' })).toEqual([10, 15, 70 / 3, 32.5, 100])
  })

  it('VWAP 标准差带按成交量加权，与手算一致；倍数 0 的带不出线', () => {
    const data: Bar[] = [
      { time: 0, open: 10, high: 10, low: 10, close: 10, volume: 1 },
      { time: 60_000, open: 20, high: 20, low: 20, close: 20, volume: 3 },
    ]
    // VWAP = (10·1 + 20·3) / 4 = 17.5；方差 = (100·1 + 400·3) / 4 − 17.5² = 325 − 306.25 = 18.75。
    const sd = Math.sqrt(18.75)
    const output = computeStudy(studyDef('vwap-twap')!, data, { source: 'close', band1: 1, band2: 2 })
    const values = (key: string) => output.plots.find((item) => item.key === key)!.values
    expect(values('vwap')).toEqual([10, 17.5])
    expect(values('upper1')[1]).toBeCloseTo(17.5 + sd)
    expect(values('lower1')[1]).toBeCloseTo(17.5 - sd)
    expect(values('upper2')[1]).toBeCloseTo(17.5 + 2 * sd)
    expect(values('lower2')[1]).toBeCloseTo(17.5 - 2 * sd)
    expect(values('upper1')[0]).toBe(10) // 只有一根时没有离散
    expect(output.bands.map((band) => band.upper)).toEqual(['upper1', 'upper2'])

    const off = computeStudy(studyDef('vwap-twap')!, data, { source: 'close', band1: 0, band2: 2 })
    expect(off.plots.map((item) => item.key)).toEqual(['vwap', 'upper2', 'lower2'])
    expect(off.bands.map((band) => band.upper)).toEqual(['upper2'])
    const none = computeStudy(studyDef('vwap-twap')!, data, { band1: 0, band2: 0 })
    expect(none.plots.map((item) => item.key)).toEqual(['vwap'])
    expect(none.bands).toEqual([])
  })

  it('一目均衡表：先行带往未来画，迟行线往过去画', () => {
    const output = computeStudy(studyDef('ichimoku')!, bars(ramp))
    expect(output.plots.find((item) => item.key === 'spanA')!.offset).toBe(25)
    expect(output.plots.find((item) => item.key === 'lagging')!.offset).toBe(-25)
  })

  it('Delta / CVD 没有价位明细时用主动买入量：Delta = 买 − 卖；连主动买入量也没有时不画', () => {
    const data = bars([1, 2, 3])
    expect(plot('delta', 'delta', data)).toEqual([6 - 4, 6 - 5, 6 - 6])
    expect(plot('cvd', 'cvd', data)).toEqual([2, 3, 3])
    expect(
      computeStudy(
        studyDef('delta')!,
        data.map(({ buyVolume: _, ...bar }) => bar),
      ).plots,
    ).toEqual([])
  })
})

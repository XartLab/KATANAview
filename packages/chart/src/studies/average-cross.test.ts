// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { AVERAGE_CROSS, averageCross } from './average-cross'
import golden from './fixtures/tsp-average-cross.json'
import { computeStudy } from './registry'

// 金样例：沪深两只股票两天的真实一分钟 K，均价与穿越照 tick-stock-panel 的口径跑出来（出处见 JSON 的 source）。

const MINUTE = 60_000
const barsOf = (rows: readonly (readonly number[])[]): Bar[] =>
  rows.map(([time, high, low, close, volume]) => ({ time, open: close, high, low, close, volume }))

/** TSP 把「正好等于均价」算在下方，等于之后往上一分就报上穿；我们等于均价不换边，这一种去掉（600000 在 12-21 开盘第二根）。 */
const expected = ({ bars, average, crosses }: (typeof golden.cases)[number]) =>
  crosses.filter(({ index }) => bars[index - 1][3] !== average[index - 1])

describe('分时均价穿越', () => {
  for (const sample of golden.cases)
    it(`对 TSP 金样例：${sample.name}`, () => {
      const { average, crosses } = averageCross(barsOf(sample.bars))
      average.forEach((value, index) => expect(value, `#${index}`).toBeCloseTo(sample.average[index], 8))
      expect(crosses).toEqual(expected(sample))
    })

  const sample = golden.cases[0]
  const bars = barsOf(sample.bars)

  it('换日从头算：均价线在日界断开，当天第一根不标', () => {
    const { starts, crosses } = averageCross(bars)
    expect(starts).toHaveLength(1)
    expect(crosses.some((cross) => cross.index === starts[0])).toBe(false)
    expect(computeStudy(AVERAGE_CROSS, bars).plots[0].breaks).toEqual(starts)
  })

  it('一字板：价等于均价，一次也不标', () => {
    const flat = bars.slice(0, 100).map((bar) => ({ ...bar, high: 10.41, low: 10.41, close: 10.41 }))
    expect(averageCross(flat).crosses).toEqual([])
  })

  it('箭头用图表的涨跌色，上穿在 K 线下方、下穿在上方；正在走的那一根走完才标', () => {
    const crosses = expected(sample)
    const last = crosses.at(-1)!
    const upto = bars.slice(0, last.index + 1)
    const env = { tick: 0.01, visible: null, colors: { up: '#f00', down: '#0f0' }, intervalMs: MINUTE }
    const walking = computeStudy(AVERAGE_CROSS, upto, {}, { ...env, now: upto.at(-1)!.time + MINUTE - 1 })
    const done = computeStudy(AVERAGE_CROSS, upto, {}, { ...env, now: upto.at(-1)!.time + MINUTE })
    expect(walking.marks!.shapes).toHaveLength(crosses.length - 1)
    expect(done.marks!.shapes).toHaveLength(crosses.length)
    for (const shape of done.marks!.shapes!)
      expect(shape).toMatchObject(
        shape.shape === 'arrow-up' ? { position: 'below', color: '#f00' } : { position: 'above', color: '#0f0' },
      )
  })

  it('日 K 上不画，读数里写只在分钟 K 上标', () => {
    const daily = computeStudy(AVERAGE_CROSS, bars, {}, { tick: 0.01, visible: null, intervalMs: 1440 * MINUTE })
    expect(daily.plots).toEqual([])
    expect(daily.marks).toBeUndefined()
    expect(daily.notes?.at(-1)).toMatchObject({ key: 'intradayOnly' })
  })
})

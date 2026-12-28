// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, StudyMarket } from '../model/types'
import { ChartModel } from '../model/chart-model'
import golden from './fixtures/tsp-volume-price.json'
import { computeStudy } from './registry'
import { sessionMinutes, tradingMinutesElapsed, volumeRatio, VOLUME_RATIO } from './volume-ratio'

// 金样例：fixtures/tsp-volume-price.json 由 tick-stock-panel@51f0929 的 compute_indicators 真跑出来。
// 盘中几例在 TSP 里把 cn_today 换成最后一根的日期、trading_minutes_elapsed 换成 elapsed；这里给同一时刻的 now（北京时间），
// 由我们自己的分钟算法算出同一个 elapsed，再比折算后的量比。

const barsOf = (rows: (typeof golden.cases)[number]['bars']): Bar[] =>
  rows.map((row) => ({ time: Date.parse(`${row.date}T00:00:00Z`), ...row, date: undefined }) as unknown as Bar)

/** 沪深的交易时段（市场包 rules-cn.ts：连续竞价两段 + 收盘集合竞价）。 */
const CN: StudyMarket = {
  priceLimitPercent: 10,
  timeZone: 'Asia/Shanghai',
  tradingSessions: [
    { from: '09:30', to: '11:30' },
    { from: '13:00', to: '14:57' },
    { from: '14:57', to: '15:00' },
  ],
}

describe('volumeRatio 对 TSP 金样例', () => {
  for (const sample of golden.cases)
    it(sample.name, () => {
      const now = 'now' in sample ? Date.parse(sample.now as string) : undefined
      if (now !== undefined) expect(tradingMinutesElapsed(now, CN)).toBe((sample as { elapsed: number }).elapsed)
      const { values } = volumeRatio(barsOf(sample.bars), { market: CN, now })
      const expected = sample.expected.volRatio
      const nonFinite = (sample.expected as { nonFinite?: { volRatio?: Record<string, string> } }).nonFinite?.volRatio
      expect(values).toHaveLength(expected.length)
      values.forEach((value, index) => {
        // TSP 在分母为 0 时得 inf / NaN（记在 nonFinite），我们不画（null）。
        if (expected[index] === null) {
          expect(value, `#${index}`).toBeNull()
          if (nonFinite?.[index]) expect(['inf', 'nan']).toContain(nonFinite[index])
        } else expect(value, `#${index}`).toBeCloseTo(expected[index]!, 10)
      })
    })
})

describe('盘中折算', () => {
  const sample = golden.cases.find((item) => item.name === 'intraday-morning')!
  const bars = barsOf(sample.bars)
  const at = (clock: string) => Date.parse(`${sample.today}T${clock}+08:00`)

  it('全天 240 分钟按时段加出来；午休不计、收盘后满、开盘前 0', () => {
    expect(sessionMinutes(CN)).toBe(240)
    expect(tradingMinutesElapsed(at('09:26:00'), CN)).toBe(0)
    expect(tradingMinutesElapsed(at('10:07:30'), CN)).toBe(37.5)
    expect(tradingMinutesElapsed(at('11:45:00'), CN)).toBe(120)
    expect(tradingMinutesElapsed(at('12:59:59'), CN)).toBe(120)
    expect(tradingMinutesElapsed(at('14:58:00'), CN)).toBe(238)
    expect(tradingMinutesElapsed(at('15:20:00'), CN)).toBe(240)
  })

  it('盘中那一根图例写「折算中 · 已过 37 分钟」；收盘后、别的日子都不折算', () => {
    const env = (now: number) => ({ tick: 0, visible: null, intervalMs: 86_400_000, market: CN, now })
    const morning = computeStudy(VOLUME_RATIO, bars, {}, env(at('10:07:40')))
    const last = bars.length - 1
    expect(morning.notes![last]).toEqual({ key: 'projected', text: 'Projected · 37 min elapsed', values: { n: 37 } })
    expect(morning.notes!.slice(0, last).every((note) => note === null)).toBe(true)
    const closed = computeStudy(VOLUME_RATIO, bars, {}, env(at('15:20:00')))
    expect(closed.notes!.every((note) => note === null)).toBe(true)
    expect(closed.plots[0].values[last]).toBeCloseTo(
      golden.cases.find((c) => c.name === 'intraday-closed')!.expected.volRatio[last]!,
      10,
    )
    const nextDay = computeStudy(VOLUME_RATIO, bars, {}, env(at('10:07:40') + 86_400_000))
    expect(nextDay.notes!.every((note) => note === null)).toBe(true)
  })

  it('没有规则（加密货币等）不折算', () => {
    expect(volumeRatio(bars, { now: at('10:07:00') }).projected).toBeNull()
  })
})

describe('量比的读数', () => {
  it('量比是倍数，读数与轴不接单位', () => {
    const model = new ChartModel({ intervalMs: 86_400_000 })
    const bars = barsOf(golden.cases[0].bars)
    model.setData(bars)
    model.setStudies([{ id: 'vr', type: 'volume-ratio' }])
    expect(model.studyReadout(null)[0].values[0].text).toMatch(/^\d+\.\d{2}$/)
  })
})

describe('非日周期', () => {
  const bars = barsOf(golden.cases[0].bars)
  it('分钟、周 K 不出图，每根都带「只在日 K 上算」的说明', () => {
    for (const intervalMs of [60_000, 7 * 86_400_000, null]) {
      const output = computeStudy(VOLUME_RATIO, bars, {}, { tick: 0, visible: null, intervalMs })
      expect(output.plots).toEqual([])
      expect(output.notes!.every((note) => note?.key === 'dailyOnly')).toBe(true)
    }
  })
})

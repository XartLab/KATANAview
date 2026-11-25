// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { barsVolumeFilter } from './bars-volume-filter'
import { computeStudy, needsTrades, resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const HOUR = 3_600_000
const ORANGE = '#ffa500'

/** 一根柱：开始于 hour 时（UTC，第 0 天），一档价位，主动买 buy、主动卖 sell、笔数 trades。 */
function bar(hour: number, buy: number, sell: number, trades: number, lastHour?: number): Bar {
  const rows = new Float64Array(PRICE_VOLUME.stride)
  rows.set([100, buy + sell, trades, buy, sell])
  return {
    time: hour * HOUR,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: buy + sell,
    priceVolumes: rows,
    ...(lastHour === undefined ? {} : { lastTime: lastHour * HOUR }),
  }
}

// 量 10 / 50 / 100 / 150；笔数 3 / 7 / 20 / 9；Delta 6 / −30 / 0 / 50；买 8 / 10 / 50 / 100；卖 2 / 40 / 50 / 50
const bars = [bar(1, 8, 2, 3), bar(5, 10, 40, 7), bar(9, 50, 50, 20), bar(13, 100, 50, 9)]

const run = (data: Bar[], inputs: StudyInputs = {}) =>
  barsVolumeFilter(data, resolveInputs(studyDef('bars-volume-filter')!, inputs)).marks!.barColors!
const hit = (...flags: number[]) => flags.map((flag) => (flag ? ORANGE : null))

describe('K 线量过滤（照 ATAS BarVolumeFilter.cs）', () => {
  it('默认：只开上限 100，成交量 ≤ 100 的柱涂橙色（边界含）', () => {
    expect(run(bars)).toEqual(hit(1, 1, 1, 0))
  })

  it('下限、上限都含边界；两个都开取交集；都关全涂', () => {
    expect(run(bars, { maxEnabled: false, minEnabled: true, min: 100 })).toEqual(hit(0, 0, 1, 1))
    expect(run(bars, { minEnabled: true, min: 50, max: 100 })).toEqual(hit(0, 1, 1, 0))
    expect(run(bars, { maxEnabled: false })).toEqual(hit(1, 1, 1, 1))
  })

  it('笔数、Delta（可为负）、主动买（Ask）、主动卖（Bid）各按自己的量比', () => {
    expect(run(bars, { type: 'ticks', minEnabled: true, min: 7, max: 9 })).toEqual(hit(0, 1, 0, 1))
    expect(run(bars, { type: 'delta', minEnabled: true, min: -30, max: 6 })).toEqual(hit(1, 1, 1, 0))
    expect(run(bars, { type: 'ask', maxEnabled: false, minEnabled: true, min: 50 })).toEqual(hit(0, 0, 1, 1))
    expect(run(bars, { type: 'bid', maxEnabled: false, minEnabled: true, min: 40 })).toEqual(hit(0, 1, 1, 1))
  })

  it('柱上没有这个量就不涂：没价位明细没有笔数、没有主动买入量没有 Delta / 买 / 卖；成交量照常比', () => {
    const plain: Bar[] = [{ time: 0, open: 1, high: 2, low: 0, close: 1, volume: 10 }]
    expect(run(plain, { type: 'ticks', maxEnabled: false })).toEqual([null])
    expect(run(plain, { type: 'delta', maxEnabled: false })).toEqual([null])
    expect(run(plain, { type: 'ask', maxEnabled: false })).toEqual([null])
    expect(run(plain, { type: 'volume' })).toEqual([ORANGE])
    // 只有 buyVolume：Delta = 买 − 卖
    const sided: Bar[] = [{ ...plain[0], buyVolume: 7 }]
    expect(run(sided, { type: 'delta', minEnabled: true, min: 4, max: 4 })).toEqual([ORANGE])
  })

  it('过滤色可改', () => {
    expect(run(bars, { color: '#112233' })[0]).toBe('#112233')
  })

  it('时间段：[开始, 结束)，柱的时间区间跟它相交才涂，结束那一刻不含', () => {
    const day = [bar(1, 1, 0, 1), bar(5, 1, 0, 1), bar(9, 1, 0, 1), bar(13, 1, 0, 1)]
    expect(run(day, { timeFilter: true, startHour: 5, endHour: 13 })).toEqual(hit(0, 1, 1, 0))
    // 分钟也算：5:30 开始，柱 5:00 的最后一笔在 6:00（跨过窗的开始）仍算
    const spanning = [bar(5, 1, 0, 1, 6), bar(5, 1, 0, 1, 5)]
    expect(run(spanning, { timeFilter: true, startHour: 5, startMinute: 30, endHour: 13 })).toEqual(hit(1, 0))
  })

  it('时间段开始晚于结束：跨午夜（ATAS 那一支只管一半情形，这里两头都算）', () => {
    const day = [bar(1, 1, 0, 1), bar(5, 1, 0, 1), bar(9, 1, 0, 1), bar(23, 1, 0, 1)]
    expect(run(day, { timeFilter: true, startHour: 22, endHour: 5 })).toEqual(hit(1, 0, 0, 1))
  })

  it('柱跨 UTC 午夜、跟开始 ≤ 结束的时间段相交就涂（#1154）：两边都算', () => {
    // 23:30 开始、最后一笔 00:30（次日）的柱
    const night = { ...bar(0, 1, 0, 1), time: 23.5 * HOUR, lastTime: 24.5 * HOUR }
    // 时间段 00:00–06:00：柱的后半截落在次日的时间段里，涂（原来按「开始时刻 < 结束」判，漏掉）
    expect(run([night], { timeFilter: true, startHour: 0, endHour: 6 })).toEqual(hit(1))
    // 时间段 23:00–23:45：柱的前半截在里面，涂
    expect(run([night], { timeFilter: true, startHour: 23, endHour: 23, endMinute: 45 })).toEqual(hit(1))
    // 时间段 01:00–06:00：整根柱都在它前面，不涂；12:00–20:00 也不相交
    expect(run([night], { timeFilter: true, startHour: 1, endHour: 6 })).toEqual(hit(0))
    expect(run([night], { timeFilter: true, startHour: 12, endHour: 20 })).toEqual(hit(0))
    // 最后一笔正好落在时间段开始那一刻（00:30）：算相交
    expect(run([night], { timeFilter: true, startHour: 0, startMinute: 30, endHour: 6 })).toEqual(hit(1))
  })

  it('开始 = 结束：时间段是空的，什么都不涂（包括跨过那一刻的柱）', () => {
    const across = { ...bar(5, 1, 0, 1), time: 5.5 * HOUR, lastTime: 6.5 * HOUR }
    expect(run([across, bar(6, 1, 0, 1)], { timeFilter: true, startHour: 6, endHour: 6 })).toEqual(hit(0, 0))
  })

  it('同一天的第二天也按 UTC 时刻比', () => {
    const second = { ...bar(5, 1, 0, 1), time: 24 * HOUR + 5 * HOUR }
    expect(run([second], { timeFilter: true, startHour: 5, endHour: 6 })).toEqual(hit(1))
  })

  it('注册表里有它：主图指标、输出跟 K 线等长，输入都有默认值', () => {
    const def = studyDef('bars-volume-filter')!
    expect(def.overlay).toBe(true)
    expect(computeStudy(def, bars).marks!.barColors).toHaveLength(bars.length)
    expect(computeStudy(def, bars).marks!.barColors).toEqual(hit(1, 1, 1, 0))
  })

  it('普通 OHLCV（没有主动买卖、价位明细）：按成交量照样涂，按 Delta 不出图', () => {
    const def = studyDef('bars-volume-filter')!
    const plain = bars.map(({ priceVolumes: _, ...rest }) => rest)
    expect([needsTrades(def), needsTrades(def, { type: 'delta' })]).toEqual([false, true])
    expect(computeStudy(def, plain).marks!.barColors).toEqual(hit(1, 1, 1, 0))
    expect(computeStudy(def, plain, { type: 'delta' }).marks?.barColors).toBeUndefined()
  })
})

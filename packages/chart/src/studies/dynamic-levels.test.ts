// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const MINUTE = 60_000
const DAY = 86_400_000

/** 一根柱：UTC 第 day 天第 minute 分钟；levels 是 [价格, 成交量, 主动买, 主动卖]（笔数记成成交量）。 */
const bar = (day: number, minute: number, levels: [number, number, number, number][]): Bar => {
  const prices = levels.map(([price]) => price)
  return {
    time: day * DAY + minute * MINUTE,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    volume: levels.reduce((sum, [, volume]) => sum + volume, 0),
    priceVolumes: Float64Array.from(levels.flatMap(([price, volume, buy, sell]) => [price, volume, volume, buy, sell])),
  }
}

const run = (bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef('dynamic-levels')!
  const out = def.compute(bars, resolveInputs(def, inputs), { tick: 1, visible: null })
  const line = (key: string) => out.plots.find((plot) => plot.key === key)!.values
  return { poc: line('poc'), vah: line('vah'), val: line('val'), out }
}

// 第 1 天两根、第 2 天一根（同一周）。第一根：100 成交 10（买 6 卖 4）、101 成交 20（买 5 卖 15）、102 成交 5（全是买）；
// 第二根 102 又成交 30（全是买）；第二天一根 50 成交 1。
const bars = [
  bar(1, 0, [
    [100, 10, 6, 4],
    [101, 20, 5, 15],
    [102, 5, 5, 0],
  ]),
  bar(1, 1, [[102, 30, 30, 0]]),
  bar(2, 0, [[50, 1, 1, 0]]),
]

describe('动态价位（照 ATAS DynamicLevels.cs）', () => {
  it('按日：POC 是累加到这根为止成交量最大的价位，价值区从 POC 往量大的一边扩到 70%；新的一天重新算', () => {
    const { poc, vah, val } = run(bars)
    // 第一根：POC 101（20）；总量 35 的 70% 是 24.5，上边 5、下边 10，加下边到 30 够了 → 100–101。
    // 第二根：102 累计 35 成了 POC；总量 65 的 70% 是 45.5，上边到头了，加下边 101 到 55 → 101–102。
    expect(poc).toEqual([101, 102, 50])
    expect(vah).toEqual([101, 102, 50])
    expect(val).toEqual([100, 101, 50])
  })

  it('按周：第二天接着累加，POC 与价值区不重来', () => {
    const { poc, vah, val } = run(bars, { period: 'week' })
    expect(poc).toEqual([101, 102, 102])
    // 第三根：总量 66 的 70% 是 46.2；102（35）往下加 101 到 55 够了。
    expect(vah).toEqual([101, 102, 102])
    expect(val).toEqual([100, 101, 101])
  })

  it('Delta 取绝对值最大的价位；Bid 看主动卖、Ask 看主动买；价值区仍按成交量', () => {
    // Delta：100 +2、101 −10、102 +5 → 101；第二根 102 到 +35。
    expect(run(bars, { type: 'delta' }).poc).toEqual([101, 102, 50])
    expect(run(bars, { type: 'delta' }).vah).toEqual(run(bars).vah)
    // Bid（主动卖）：4、15、0 → 101；第二根没有卖，101 还是最大；第二天一笔卖都没有，没有 POC（ATAS 不画 0）。
    expect(run(bars, { type: 'bid' }).poc).toEqual([101, 101, null])
    // Ask（主动买）：从高价往低价 102（5）、101（5，一样大不换）、100（6）→ 100；第二根 102 到 35。
    expect(run(bars, { type: 'ask' }).poc).toEqual([100, 102, 50])
  })

  it('一样大的价位留先加的那个（每根从高价往低价加）', () => {
    const tie = [
      bar(1, 0, [
        [100, 5, 5, 0],
        [101, 5, 5, 0],
      ]),
    ]
    expect(run(tie).poc).toEqual([101])
  })

  it('只算最近几天：更早的柱没有线；柱上没有价位明细时不出线', () => {
    expect(run(bars, { days: 1 }).poc).toEqual([null, null, 50])
    const plain = bars.map(({ priceVolumes: _, ...rest }) => rest)
    const { poc, vah } = run(plain)
    expect(poc).toEqual([null, null, null])
    expect(vah).toEqual([null, null, null])
  })

  it('画三条线：POC 橙色阶梯线，价值区上下沿之间填底色；要逐笔建的柱', () => {
    const { out } = run(bars)
    expect(out.plots.map((plot) => [plot.key, plot.kind, plot.color])).toEqual([
      ['poc', 'step', '#ffa500'],
      ['vah', 'line', 'rgba(191,67,67,0.75)'],
      ['val', 'line', 'rgba(191,67,67,0.75)'],
    ])
    expect(out.bands).toEqual([{ upper: 'vah', lower: 'val', color: 'rgba(191,67,67,0.1)' }])
    expect(studyDef('dynamic-levels')!.needs).toBe('trades')
  })
})

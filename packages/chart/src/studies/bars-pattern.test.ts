// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { barsPattern } from './bars-pattern'
import { computeStudy, needsTrades, resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：开高低收，价位明细每行 [价, 量, 笔数, 主动买, 主动卖]。 */
function bar(open: number, high: number, low: number, close: number, rows: number[][]): Bar {
  const levels = new Float64Array(rows.length * PRICE_VOLUME.stride)
  rows.forEach((row, k) => levels.set(row, k * PRICE_VOLUME.stride))
  return { time: 0, open, high, low, close, volume: rows.reduce((sum, row) => sum + row[1], 0), priceVolumes: levels }
}

// 最小价位 0.5。
// A 阳线 100→102，高 104 低 99：整根 10 格、实体 4 格、上影 4 格、下影 2 格；量 20、主动买 12、卖 8（Delta 4）、笔数 10；最大量在 101（实体里）
const A = bar(100, 104, 99, 102, [
  [99.5, 4, 2, 1, 3],
  [101, 10, 5, 7, 3],
  [103, 6, 3, 4, 2],
])
// B 阴线 102→100，高 103 低 98：整根 10 格、实体 4 格、上影 2 格、下影 4 格；量 15、买 3、卖 12（Delta −9）、笔数 7；最大量在 98.5（下影线）
const B = bar(102, 103, 98, 100, [
  [98.5, 12, 6, 2, 10],
  [102.5, 3, 1, 1, 2],
])
// C 十字 100→100，高 101 低 99.5：整根 3 格、实体 0 格、上影 2 格、下影 1 格；量 5、买 3、卖 2（Delta 1）、笔数 4；最大量在 100.5（上影线）
const C = bar(100, 101, 99.5, 100, [[100.5, 5, 4, 3, 2]])
// D 阳线 100→101，高 101 低 100：整根 2 格、实体 2 格、没有影线；量 40、主动买 10（卖 30、Delta −20）；没有价位明细（没有笔数、最大量价位）
const D: Bar = { time: 0, open: 100, high: 101, low: 100, close: 101, volume: 40, buyVolume: 10 }
const BARS = [A, B, C, D]
const BLUE = '#3c86d8'

const def = () => studyDef('bars-pattern')!
/** 涂了色的柱的序号。 */
const painted = (inputs: StudyInputs = {}, bars: Bar[] = BARS, tick = 0.5) =>
  (barsPattern(bars, resolveInputs(def(), inputs), { tick, visible: null }).marks?.barColors ?? [])
    .map((color, index) => (color === null ? -1 : index))
    .filter((index) => index >= 0)

describe('Bars Pattern（照 ATAS BarsPattern.cs）', () => {
  it('只开 OHLC 的条件不要逐笔（#1156）：普通 K 线上方向、高度照样涂色；开了 Delta 才要逐笔，普通 K 线上不出图', () => {
    // 普通 OHLCV：没有价位明细、没有主动买入量
    const plain: Bar[] = [A, B, C, D].map(({ priceVolumes: _rows, buyVolume: _buy, ...rest }) => rest)
    const paint = (inputs: StudyInputs) =>
      (computeStudy(def(), plain, inputs, { tick: 0.5, visible: null }).marks?.barColors ?? [])
        .map((color, index) => (color === null ? -1 : index))
        .filter((index) => index >= 0)
    expect(needsTrades(def(), {})).toBe(false)
    expect(needsTrades(def(), { direction: 'bull', minHeightOn: true, minVolumeOn: true, moreThanSmaOn: true })).toBe(
      false,
    )
    expect(paint({ direction: 'bull' })).toEqual([0, 3])
    expect(paint({ minHeightOn: true, minHeight: 10 })).toEqual([0, 1])
    // 开了要逐笔的条件：主动买 / 主动卖 / Delta / 笔数 / 最大量价位的位置，任一个都要；普通 K 线上不出图（computeStudy 给空输出）
    const needing: StudyInputs[] = [
      { minDeltaOn: true },
      { maxBuyOn: true },
      { minSellOn: true },
      { maxTradesOn: true },
      { location: 'body' },
    ]
    for (const inputs of needing) expect(needsTrades(def(), inputs)).toBe(true)
    expect(computeStudy(def(), plain, { minDeltaOn: true }).marks).toBeUndefined()
  })

  it('在注册表里；什么条件也没开时每根都涂默认蓝，输出按柱对齐', () => {
    expect(def()).toBeDefined()
    const output = barsPattern(BARS, resolveInputs(def(), {}), { tick: 0.5, visible: null })
    expect(output.marks?.barColors).toEqual([BLUE, BLUE, BLUE, BLUE])
  })

  it('涂色可改', () => {
    const output = barsPattern(BARS, resolveInputs(def(), { color: '#ff00ff', direction: 'dodge' }), {
      tick: 0.5,
      visible: null,
    })
    expect(output.marks?.barColors).toEqual([null, null, '#ff00ff', null])
  })

  it('方向：阳线收 > 开、阴线收 < 开、十字收 = 开', () => {
    expect(painted({ direction: 'bull' })).toEqual([0, 3])
    expect(painted({ direction: 'bear' })).toEqual([1])
    expect(painted({ direction: 'dodge' })).toEqual([2])
  })

  it('整根高度、实体高度、较长影线高度：按最小价位数，上下限含边界', () => {
    expect(painted({ minHeightOn: true, minHeight: 10 })).toEqual([0, 1])
    expect(painted({ maxHeightOn: true, maxHeight: 3 })).toEqual([2, 3])
    expect(painted({ minHeightOn: true, minHeight: 3, maxHeightOn: true, maxHeight: 9 })).toEqual([2])
    expect(painted({ minBodyOn: true, minBody: 4 })).toEqual([0, 1])
    expect(painted({ maxBodyOn: true, maxBody: 2 })).toEqual([2, 3])
    expect(painted({ minWickOn: true, minWick: 4 })).toEqual([0, 1])
    expect(painted({ maxWickOn: true, maxWick: 2 })).toEqual([2, 3])
  })

  it('开关没开时数值不起作用', () => {
    expect(painted({ minHeight: 10, maxBody: 0 })).toEqual([0, 1, 2, 3])
  })

  it('成交量上下限，含边界', () => {
    expect(painted({ minVolumeOn: true, minVolume: 15 })).toEqual([0, 1, 3])
    expect(painted({ maxVolumeOn: true, maxVolume: 15 })).toEqual([1, 2])
    expect(painted({ minVolumeOn: true, minVolume: 15, maxVolumeOn: true, maxVolume: 20 })).toEqual([0, 1])
  })

  it('比前 N 根的量之和 / 均线大：严格大于，前面不够 N 根不满足', () => {
    // 量依次 20、15、5、40：最后一根前 3 根之和 40，不严格大于；前 2 根之和 20
    expect(painted({ moreThanSumOn: true, moreThanSum: 3 })).toEqual([])
    expect(painted({ moreThanSumOn: true, moreThanSum: 2 })).toEqual([3])
    expect(painted({ moreThanSumOn: true, moreThanSum: 1 })).toEqual([3])
    // 均线：第 2 根前 2 根均线 17.5，5 不大于；第 4 根 40 > 10
    expect(painted({ moreThanSmaOn: true, moreThanSma: 2 })).toEqual([3])
    expect(painted({ moreThanSmaOn: true, moreThanSma: 1 })).toEqual([3])
    expect(painted({ moreThanSmaOn: true, moreThanSma: 5 })).toEqual([])
  })

  it('主动买、主动卖、Delta 的上下限；柱上只有主动买入量时也按它算', () => {
    expect(painted({ minBuyOn: true, minBuy: 4 })).toEqual([0, 3])
    expect(painted({ maxBuyOn: true, maxBuy: 3 })).toEqual([1, 2])
    expect(painted({ minSellOn: true, minSell: 12 })).toEqual([1, 3])
    expect(painted({ maxSellOn: true, maxSell: 3 })).toEqual([2])
    expect(painted({ minDeltaOn: true, minDelta: 0 })).toEqual([0, 2])
    expect(painted({ maxDeltaOn: true, maxDelta: -9 })).toEqual([1, 3])
    expect(painted({ minDeltaOn: true, minDelta: -9, maxDeltaOn: true, maxDelta: 1 })).toEqual([1, 2])
  })

  it('笔数上下限；没有价位明细的柱没有笔数，开了条件就不满足', () => {
    expect(painted({ minTradesOn: true, minTrades: 7 })).toEqual([0, 1])
    expect(painted({ maxTradesOn: true, maxTrades: 7 })).toEqual([1, 2])
  })

  it('最大量价位：上影线在实体上沿之上、下影线在实体下沿之下、实体含两端；没有价位明细的不满足', () => {
    expect(painted({ location: 'body' })).toEqual([0])
    expect(painted({ location: 'upper' })).toEqual([2])
    expect(painted({ location: 'lower' })).toEqual([1])
    // 实体上沿正好是最大量价位：算实体
    const edge = bar(100, 102, 99, 101, [
      [101, 9, 1, 5, 4],
      [99, 1, 1, 1, 0],
    ])
    expect(painted({ location: 'body' }, [edge])).toEqual([0])
    expect(painted({ location: 'upper' }, [edge])).toEqual([])
    // 并列取最低一档
    const tie = bar(100, 102, 99, 101, [
      [99, 5, 1, 3, 2],
      [102, 5, 1, 3, 2],
    ])
    expect(painted({ location: 'lower' }, [tie])).toEqual([0])
  })

  it('几个条件一起：全满足才涂', () => {
    expect(painted({ direction: 'bull', minHeightOn: true, minHeight: 10 })).toEqual([0])
    expect(painted({ direction: 'bear', minDeltaOn: true, minDelta: 0 })).toEqual([])
    expect(painted({ direction: 'bull', minVolumeOn: true, minVolume: 30, minSellOn: true, minSell: 30 })).toEqual([3])
  })

  it('数据缺的不编：没有最小价位又没有价位明细可推时高度条件都不满足；没主动买卖时量类条件不满足', () => {
    expect(painted({ minHeightOn: true, minHeight: 1 }, [D], 0)).toEqual([])
    expect(painted({ minHeightOn: true, minHeight: 1 }, [D], 0.5)).toEqual([0])
    const plain: Bar = { time: 0, open: 1, high: 2, low: 1, close: 2, volume: 9 }
    expect(painted({ minBuyOn: true, minBuy: 0 }, [plain])).toEqual([])
    expect(painted({ minDeltaOn: true, minDelta: -1e9 }, [plain])).toEqual([])
    expect(painted({ minVolumeOn: true, minVolume: 1 }, [plain])).toEqual([0])
  })

  it('图表没给最小价位时按价位明细里相邻档的最小差', () => {
    // A 的相邻档差 1.5、2，最小 1.5：整根 5 ÷ 1.5 ≈ 3.33 格
    expect(painted({ minHeightOn: true, minHeight: 3.3, maxHeightOn: true, maxHeight: 3.4 }, [A], 0)).toEqual([0])
  })

  it('大价格、小价位：恰在高度上下限上的柱不被浮点误差挤出去', () => {
    const big = (low: number, high: number): Bar => ({ time: 0, open: low, high, low, close: high, volume: 1 })
    expect(
      painted({ maxHeightOn: true, maxHeight: 6, minHeightOn: true, minHeight: 6 }, [big(100000.01, 100000.07)], 0.01),
    ).toEqual([0])
    expect(painted({ minHeightOn: true, minHeight: 1 }, [big(100000.001, 100000.002)], 0.001)).toEqual([0])
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：开、高、低、收，总量 100，主动买 buy；柱内 Delta 的最高 maxDelta、最低 minDelta。 */
const bar = (open: number, close: number, buy: number, maxDelta?: number, minDelta?: number): Bar => ({
  time: 0,
  open,
  high: Math.max(open, close) + 1,
  low: Math.min(open, close) - 1,
  close,
  volume: 100,
  buyVolume: buy,
  maxDelta,
  minDelta,
})

const run = (bars: Bar[], inputs: StudyInputs = {}, tick = 0.5) => {
  const def = studyDef('delta-strength')!
  return def.compute(bars, resolveInputs(def, inputs), { tick, visible: null }).marks?.dots ?? []
}

const UP = '#5bd36b'
const DOWN = '#ff5a5a'

describe('Delta 强度（照 ATAS DeltaStrength.cs，开关对负 Delta 也生效这一处不同）', () => {
  // Delta = 2 × buy − 100。buy 95 → Delta 90，柱内最高 95：比 94.7%，在 [90%, 98%] 里
  const positive = bar(10, 12, 95, 95, -5)
  // buy 5 → Delta −90，柱内最低 −95：同样 94.7%
  const negative = bar(12, 10, 5, 5, -95)

  it('正 Delta 落在 [最小值%, 最大值%] 里：在最低价下方两个最小价位画涨色点', () => {
    expect(run([positive])).toEqual([{ index: 0, price: 9 - 1, color: UP, size: 5, offset: 6 }])
  })

  it('负 Delta 落在区间里：在最高价上方两个最小价位画跌色点', () => {
    expect(run([negative])).toEqual([{ index: 0, price: 13 + 1, color: DOWN, size: 5, offset: -6 }])
  })

  it('比例低于最小值、高于最大值都不画', () => {
    // Delta 80 / 最高 95 = 84% < 90%
    expect(run([bar(10, 12, 90, 95, 0)])).toEqual([])
    // Delta 100 / 最高 100 = 100% > 98%
    expect(run([bar(10, 12, 100, 100, 0)])).toEqual([])
    expect(run([bar(12, 10, 0, 0, -100)])).toEqual([])
    // Delta 负、柱内最低是 0（不为负）：不判
    expect(run([bar(12, 10, 5, 5, 0)])).toEqual([])
  })

  it('改最小值、最大值：边界上的算（≥ 最小、≤ 最大）', () => {
    expect(run([bar(10, 12, 90, 95, 0)], { min: 84 })).toHaveLength(1)
    // Delta 90 / 最高 90 = 100%
    expect(run([bar(10, 12, 95, 90, 0)], { max: 100 })).toHaveLength(1)
    expect(run([bar(10, 12, 95, 90, 0)], { max: 99 })).toEqual([])
  })

  it('正 Delta 一边：关掉最大值（或最小值）就不判它', () => {
    expect(run([bar(10, 12, 100, 100, 0)], { maxEnabled: false })).toHaveLength(1)
    expect(run([bar(10, 12, 90, 95, 0)], { minEnabled: false })).toHaveLength(1)
  })

  it('负 Delta 一边也一样（#1149，跟 ATAS 不同）：只开最大值只查最大值边界，只开最小值只查最小值边界', () => {
    // Delta −100 / 最低 −100 = 100% > 98%：只开最小值时不查最大值，画；只开最大值时照查，不画
    expect(run([bar(12, 10, 0, 0, -100)], { maxEnabled: false })).toHaveLength(1)
    expect(run([bar(12, 10, 0, 0, -100)], { minEnabled: false })).toEqual([])
    // Delta −80 / 最低 −95 = 84% < 90%：只开最大值时不查最小值，画；只开最小值时照查，不画
    expect(run([bar(12, 10, 10, 0, -95)], { minEnabled: false })).toHaveLength(1)
    expect(run([bar(12, 10, 10, 0, -95)], { maxEnabled: false })).toEqual([])
  })

  it('正负两边对称：同样的比例、同样的开关，正 Delta 画几个点，负 Delta 就画几个', () => {
    const cases = [
      [100, 100],
      [95, 95],
      [90, 95],
      [99, 100],
    ] as const
    for (const maxEnabled of [true, false])
      for (const minEnabled of [true, false]) {
        const inputs = { maxEnabled, minEnabled }
        for (const [buy, high] of cases) {
          // 正：Delta = 2 × buy − 100、柱内最高 high；负：镜像过来，Delta = 100 − 2 × buy、柱内最低 −high
          const up = run([bar(10, 12, buy, high, 0)], inputs).length
          const down = run([bar(12, 10, 100 - buy, 0, -high)], inputs).length
          expect([buy, high, maxEnabled, minEnabled, down]).toEqual([buy, high, maxEnabled, minEnabled, up])
        }
      }
  })

  it('两个都关整个指标不画', () => {
    expect(run([positive, negative], { maxEnabled: false, minEnabled: false })).toEqual([])
  })

  it('K 线方向过滤：看涨收 > 开、看跌收 < 开、任意', () => {
    const bullPos = positive // 开 10 收 12
    const bearPos = bar(12, 10, 95, 95, -5)
    expect(run([bullPos, bearPos], { posFilter: 'bull' }).map((dot) => dot.index)).toEqual([0])
    expect(run([bullPos, bearPos], { posFilter: 'bear' }).map((dot) => dot.index)).toEqual([1])
    expect(run([bullPos, bearPos], { posFilter: 'all' }).map((dot) => dot.index)).toEqual([0, 1])
    const bullNeg = bar(10, 12, 5, 5, -95)
    expect(run([bullNeg, negative], { negFilter: 'bull' }).map((dot) => dot.index)).toEqual([0])
    expect(run([bullNeg, negative], { negFilter: 'bear' }).map((dot) => dot.index)).toEqual([1])
    // 两边的过滤互不影响
    expect(run([positive, negative], { posFilter: 'bear' }).map((dot) => dot.color)).toEqual([DOWN])
  })

  it('Delta 恰好 0 且最小值 ≤ 0：在最低价下方画灰点；最小值 > 0 不画', () => {
    const flat = bar(10, 11, 50, 20, -20)
    expect(run([flat], { min: 0 })).toEqual([
      { index: 0, price: 9 - 1, color: 'rgba(128,128,128,0.9)', size: 5, offset: 6 },
    ])
    expect(run([flat])).toEqual([])
  })

  it('最小价位未知（0）：只按像素往外挪', () => {
    expect(run([positive], {}, 0)).toEqual([{ index: 0, price: 9, color: UP, size: 5, offset: 6 }])
    expect(run([negative], {}, 0)).toEqual([{ index: 0, price: 13, color: DOWN, size: 5, offset: -6 }])
  })

  it('没有主动买卖或柱内 Delta 高低的柱不画，不拿别的数冒充', () => {
    expect(run([{ ...positive, buyVolume: undefined }])).toEqual([])
    expect(run([{ ...positive, maxDelta: undefined, minDelta: undefined }])).toEqual([])
  })

  it('点按柱的序号对齐', () => {
    expect(run([bar(10, 11, 60, 60, 0), positive, negative]).map((dot) => dot.index)).toEqual([1, 2])
  })
})

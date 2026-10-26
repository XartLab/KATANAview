// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：spreads 是 [买一, 卖一, 主动卖量, 主动买量] 的段，按成交先后。 */
const bar = (time: number, spreads?: number[][]): Bar => ({
  time,
  open: 100,
  high: 101,
  low: 100,
  close: 100,
  volume: 1,
  ...(spreads ? { spreads: Float64Array.from(spreads.flat()) } : {}),
})

const run = (bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef('spread-volumes')!
  return def.compute(bars, resolveInputs(def, inputs), { tick: 1, visible: null }).marks!.slots!
}
const slots = (bars: Bar[], inputs: StudyInputs = {}) =>
  run(bars, inputs).map((slot) => [slot.slot, slot.price, slot.color, slot.grow, slot.value])

const BUY = '#5bd36b'
const SELL = '#ff5a5a'

describe('价差成交量（照 ATAS SpreadVolume.cs）', () => {
  // 第一根两段：[100, 101] 卖 3 买 2，[101, 102] 买 4；第二根没有段；第三根一段 [99, 100] 卖 1.5。
  const bars = [
    bar(0, [
      [100, 101, 3, 2],
      [101, 102, 0, 4],
    ]),
    bar(1),
    bar(2, [[99, 100, 1.5, 0]]),
  ]

  it('最新的一段是第 0 格，往左一段一格；主动买写在卖一（绿、往上撑）、主动卖写在买一（红、往下撑），是 0 的那边不画', () => {
    expect(slots(bars)).toEqual([
      [0, 99, SELL, 'down', 1.5],
      [1, 102, BUY, 'up', 4],
      [2, 101, BUY, 'up', 2],
      [2, 100, SELL, 'down', 3],
    ])
  })

  it('格子按 ATAS 的默认：宽 20px、间距 0、离最后一根柱 1px，最小高 14px；可调', () => {
    expect(run(bars).map(({ width, gap, offset, minHeight }) => [width, gap, offset, minHeight])[0]).toEqual([
      20, 0, 1, 14,
    ])
    expect(run(bars, { width: 30, spacing: 2, offset: 0 })[0]).toMatchObject({ width: 30, gap: 2, offset: 0 })
  })

  it('只画最近 count 段；柱上没有价差分段时什么都不画；要逐笔建的柱', () => {
    expect(slots(bars, { count: 2 })).toEqual([
      [0, 99, SELL, 'down', 1.5],
      [1, 102, BUY, 'up', 4],
    ])
    expect(slots([bar(0), bar(1)])).toEqual([])
    expect(studyDef('spread-volumes')!.needs).toBe('trades')
  })
})

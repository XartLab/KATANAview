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

const boxes = (bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef('spread-volumes')!
  return def
    .compute(bars, resolveInputs(def, inputs), { tick: 1, visible: null })
    .marks!.boxes!.map((box) => [box.index, box.price, box.color, box.value])
}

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

  it('最新的一段在最后一根柱上，往左一段一根；主动买写在卖一（绿）、主动卖写在买一（红），是 0 的那边不画', () => {
    expect(boxes(bars)).toEqual([
      [2, 99, SELL, 1.5],
      [1, 102, BUY, 4],
      [0, 101, BUY, 2],
      [0, 100, SELL, 3],
    ])
  })

  it('只画最近 count 段；排到第一根柱左边的不画', () => {
    expect(boxes(bars, { count: 2 })).toEqual([
      [2, 99, SELL, 1.5],
      [1, 102, BUY, 4],
    ])
    const many = [
      bar(0, [
        [100, 101, 1, 1],
        [100, 102, 1, 1],
        [100, 103, 1, 1],
      ]),
    ]
    expect(boxes(many).map(([index]) => index)).toEqual([0, 0])
  })

  it('柱上没有价差分段时什么都不画；要逐笔建的柱', () => {
    expect(boxes([bar(0), bar(1)])).toEqual([])
    expect(studyDef('spread-volumes')!.needs).toBe('trades')
  })
})

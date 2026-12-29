// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { scoreBand } from './score-band'

// 市场环境的五档（TSP regime_builder：70 / 55 / 45 / 30，再低弱势），阈值线给的次序不定。
const LINES = [
  { value: 55, band: '偏强' },
  { value: 70, band: '强势' },
  { value: 30, band: '偏弱' },
  { value: 45, band: '震荡' },
]

describe('scoreBand', () => {
  it('分数落在哪一档：线上（含）到上一条线（不含）', () => {
    expect(scoreBand(97, LINES, '弱势')).toEqual({ name: '强势', from: 70, to: null })
    expect(scoreBand(70, LINES, '弱势')).toEqual({ name: '强势', from: 70, to: null })
    expect(scoreBand(69.9, LINES, '弱势')).toEqual({ name: '偏强', from: 55, to: 70 })
    expect(scoreBand(45, LINES, '弱势')).toEqual({ name: '震荡', from: 45, to: 55 })
    expect(scoreBand(18, LINES, '弱势')).toEqual({ name: '弱势', from: null, to: 30 })
  })
  it('没有最低档的名字、没有档名、分数不是数：给 null', () => {
    expect(scoreBand(18, LINES)).toBeNull()
    expect(scoreBand(80, [{ value: 70 }])).toBeNull()
    expect(scoreBand(Number.NaN, LINES, '弱势')).toBeNull()
  })
})

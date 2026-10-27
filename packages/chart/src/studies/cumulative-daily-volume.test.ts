// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { cumulativeDailyVolume } from './cumulative-daily-volume'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const HOUR = 3_600_000
const MIDNIGHT = Date.UTC(2026, 9, 8)

const bar = (time: number, volume: number): Bar => ({ time, open: 100, high: 101, low: 99, close: 100, volume })

// 前一天 22、23 点两根，新的一天 0、1、2 点三根（第 0 点那根没有成交量）
const bars = [
  bar(MIDNIGHT - 2 * HOUR, 5),
  bar(MIDNIGHT - HOUR, 3),
  bar(MIDNIGHT, 4),
  bar(MIDNIGHT + HOUR, 0),
  bar(MIDNIGHT + 2 * HOUR, 6),
]

const run = (input: StudyInputs = {}) => {
  const def = studyDef('cumulative-daily-volume')!
  return def.compute(bars, resolveInputs(def, input), { tick: 0, visible: null })
}

describe('日内累计成交量（照 ATAS CumulativeDailyVolume.cs）', () => {
  it('每天从 0 累加，UTC 零点那根清零重算', () => {
    const [plot] = run().plots
    expect(plot.values).toEqual([5, 8, 4, 4, 10])
  })

  it('新的一天第一根没有成交量时不画（ATAS 不画 0），之后接着累加', () => {
    const empty = [bar(MIDNIGHT - HOUR, 3), bar(MIDNIGHT, 0), bar(MIDNIGHT + HOUR, 2)]
    expect(cumulativeDailyVolume(empty, { style: 'histogram', color: '#3c86d8' }).plots[0].values).toEqual([3, null, 2])
  })

  it('默认蓝色柱状；可改成线和别的颜色', () => {
    const [bars1] = run().plots
    expect(bars1).toMatchObject({ kind: 'histogram', color: '#3c86d8', key: 'volume' })
    const [line] = run({ style: 'line', color: '#ff0000' }).plots
    expect(line).toMatchObject({ kind: 'line', color: '#ff0000' })
    expect(line.values).toEqual([5, 8, 4, 4, 10])
  })

  it('是副图指标，没有水平线与填充带', () => {
    const def = studyDef('cumulative-daily-volume')!
    expect(def.overlay).toBe(false)
    const output = run()
    expect(output.levels).toEqual([])
    expect(output.bands).toEqual([])
  })
})

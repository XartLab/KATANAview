// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：开、高、低、收，主动买 buy（总量 10，主动卖是 10 − buy）。 */
const bar = (open: number, high: number, low: number, close: number, buy: number): Bar => ({
  time: 0,
  open,
  high,
  low,
  close,
  volume: 10,
  buyVolume: buy,
})

const run = (bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef('delta-turnaround')!
  return def.compute(bars, resolveInputs(def, inputs), { tick: 0.5, visible: null }).marks?.shapes
}

describe('Delta 反转（照 ATAS DeltaTurnaround.cs）', () => {
  // 两根阳线后：阴线、高点不低于上一根、Delta 负（主动买 3 < 主动卖 7）
  const down = [bar(100, 102, 99, 101, 6), bar(101, 104, 100, 103, 6), bar(103, 104, 100, 101, 3)]
  // 两根阴线后：阳线、低点不高于上一根、Delta 正
  const up = [bar(103, 104, 101, 102, 4), bar(102, 103, 99, 100, 4), bar(100, 102, 98, 101, 8)]

  it('两根阳线后的阴线、创新高、Delta 为负：在 K 线上方画向下箭头', () => {
    expect(run(down)).toEqual([{ index: 2, position: 'above', shape: 'arrow-down', color: '#ff5a5a' }])
  })

  it('两根阴线后的阳线、创新低、Delta 为正：在 K 线下方画向上箭头', () => {
    expect(run(up)).toEqual([{ index: 2, position: 'below', shape: 'arrow-up', color: '#5bd36b' }])
  })

  it('少一条不画：Delta 同号、高点低于上一根、前面只有一根阳线、柱上没有主动买卖', () => {
    expect(run([down[0], down[1], { ...down[2], buyVolume: 7 }])).toEqual([])
    expect(run([down[0], down[1], { ...down[2], high: 103.5 }])).toEqual([])
    expect(run([up[0], down[1], down[2]])).toEqual([])
    expect(run([down[0], down[1], { ...down[2], buyVolume: undefined }])).toEqual([])
  })

  it('高点正好等于上一根也算（ATAS 用 ≥）；头两根不判', () => {
    expect(run(down)?.map((shape) => shape.index)).toEqual([2])
    expect(run(down.slice(1))).toEqual([])
  })

  it('向上、向下信号可以分别关', () => {
    expect(run(down, { down: false })).toEqual([])
    expect(run(up, { up: false })).toEqual([])
    expect(run(up, { down: false })).toHaveLength(1)
  })
})

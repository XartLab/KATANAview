// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { absorption } from './absorption'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：开 / 高 / 低 / 收、成交量、主动买量。 */
const bar = (open: number, high: number, low: number, close: number, volume: number, buyVolume: number): Bar => ({
  time: 0,
  open,
  high,
  low,
  close,
  volume,
  buyVolume,
})

// 前两根：量 100、振幅 10，均量 100、均振幅 10（period 取 2）
const base = [bar(100, 105, 95, 100, 100, 50), bar(100, 105, 95, 100, 100, 50)]
const run = (last: Bar, inputs: StudyInputs = {}) =>
  absorption([...base, last], resolveInputs(studyDef('absorption')!, { period: 2, ...inputs })).marks!.shapes!

describe('吸收（自拟判据）', () => {
  it('主动买被吸收：量 250（≥ 2 × 100）、买 200 卖 50（占比 0.6）、收 − 开 = 1 ≤ 0.2 × 10 → 最高价上方打跌色点', () => {
    expect(run(bar(100, 106, 98, 101, 250, 200))).toEqual([
      { index: 2, position: 'above', shape: 'circle', color: '#ff5a5a' },
    ])
  })

  it('主动卖被吸收：卖 200 买 50、收 − 开 = −1 → 最低价下方打涨色点；收得比开还低也算价格没被推出去', () => {
    expect(run(bar(100, 102, 94, 99, 250, 50))).toEqual([
      { index: 2, position: 'below', shape: 'circle', color: '#5bd36b' },
    ])
    expect(run(bar(100, 106, 98, 95, 250, 200))).toHaveLength(1)
  })

  it('边界：占比、量、推进刚好达标仍算', () => {
    // 量 200 = 2 × 100，买 160 卖 40 → 占比 0.6，推进 2 = 0.2 × 10
    expect(run(bar(100, 106, 98, 102, 200, 160))).toHaveLength(1)
  })

  it('量不够、不够单边、价格推出去了，都不打点', () => {
    expect(run(bar(100, 106, 98, 101, 199, 160))).toEqual([]) // 量 < 2 倍
    expect(run(bar(100, 106, 98, 101, 250, 190))).toEqual([]) // 占比 0.52
    expect(run(bar(100, 106, 98, 103, 250, 200))).toEqual([]) // 推进 3 > 2
  })

  it('没有主动买卖（没有 buyVolume 与价位明细）不打点；第 0 根不判；Delta 为 0 不打点', () => {
    const plain: Bar = { time: 0, open: 100, high: 106, low: 98, close: 101, volume: 250 }
    expect(run(plain)).toEqual([])
    expect(run(bar(100, 106, 98, 101, 250, 125))).toEqual([])
    const out = absorption([bar(100, 106, 98, 101, 250, 200)], resolveInputs(studyDef('absorption')!, {}))
    expect(out.marks!.shapes).toEqual([])
  })

  it('参数可调：均量倍数改成 3 就不再满足', () => {
    expect(run(bar(100, 106, 98, 101, 250, 200), { volumeFactor: 3 })).toEqual([])
  })

  it('已注册，指标库按 id 找得到', () => {
    expect(studyDef('absorption')?.overlay).toBe(true)
  })
})

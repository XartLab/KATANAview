// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { HISTORY } from '../../e2e/fixtures/btcusdt-1m'
import { DAY } from '../../e2e/fixtures/btcusdt-1m-day'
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

// 前两根：量 100、振幅 10，均量 100、均振幅 10（period 取 2）。判据的用例写明阈值（量 2 倍、占比 0.6、推进 0.2），
// 不跟着默认值走；默认值按真实行情的命中率核对，见下面「默认阈值」。
const base = [bar(100, 105, 95, 100, 100, 50), bar(100, 105, 95, 100, 100, 50)]
const strict = { period: 2, volumeFactor: 2, dominance: 0.6, progress: 0.2 }
const run = (last: Bar, inputs: StudyInputs = {}) =>
  absorption([...base, last], resolveInputs(studyDef('absorption')!, { ...strict, ...inputs })).marks!.shapes!

describe('吸收（判据）', () => {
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

describe('吸收的默认阈值（#1136：按真实行情校准，命中约 2–5% 的柱）', () => {
  const share = (bars: readonly Bar[]) =>
    absorption(bars, resolveInputs(studyDef('absorption')!, {})).marks!.shapes!.length / bars.length

  it('默认是量 ≥ 2 倍均量、|Delta| ÷ 量 ≥ 0.4、推进 ≤ 0.6 倍均振幅，均量与均振幅看前 20 根', () => {
    const values = resolveInputs(studyDef('absorption')!, {})
    expect([values.period, values.volumeFactor, values.dominance, values.progress]).toEqual([20, 2, 0.4, 0.6])
  })

  it('在录下的币安 BTCUSDT 1 分钟真实行情上，默认参数命中的柱占比落在 2%–5%', () => {
    // 一整天 1440 根（2026-11-14 UTC）：33 根，2.29%；150 根那份（2026-10-06）：7 根，4.67%
    expect(share(DAY)).toBeGreaterThanOrEqual(0.02)
    expect(share(DAY)).toBeLessThanOrEqual(0.05)
    expect(share(HISTORY)).toBeGreaterThanOrEqual(0.02)
    expect(share(HISTORY)).toBeLessThanOrEqual(0.05)
  })
})

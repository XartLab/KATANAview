// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const bar = (open: number, high: number, low: number, close: number, volume: number): Bar => ({
  time: 0,
  open,
  high,
  low,
  close,
  volume,
})

const run = (bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef('vsa-better-volume')!
  return def.compute(bars, resolveInputs(def, inputs), { tick: 1, visible: null }).plots
}

// 量 × 幅度、量 ÷ 幅度逐根：20 / 5、60 / 15、80 / 5、0 / 0（一字柱）、24 / 6、32 / 2。
const bars = [
  bar(10, 12, 10, 12, 10),
  bar(12, 13, 11, 11.5, 30),
  bar(11, 15, 11, 14, 20),
  bar(14, 14, 14, 14, 5),
  bar(14, 15, 13, 14, 12),
  bar(14, 18, 14, 15, 8),
]

describe('VSA 优选成交量（照 ATAS VsaBetterVolume.cs）', () => {
  it('柱的颜色照源码逐条判，后面的盖前面的（回看 3 根）', () => {
    const [volume] = run(bars, { lookBack: 3, period: 2 })
    expect(volume.values).toEqual([10, 30, 20, 5, 12, 8])
    expect(volume.colors).toEqual([
      // 第一根：量 × 幅度与量 ÷ 幅度都是最高（只有它自己），收在中点上方 → 先红再绿，两者都成立是品红
      '#8b008b',
      // 第二根：两项都最高，但收在中点或之下、收 ≤ 开，最后一条下跌高潮盖掉品红
      '#d3d3d3',
      // 第三根：量 × 幅度最高、收在中点之上、收 ≥ 开 → 上涨高潮红
      '#8b0000',
      // 第四根一字柱：量是 20 根里最低的（黄），量 × 幅度是 0，比的「最高量 ÷ 幅度」也是 0 → 绿（照源码）
      '#5bd36b',
      // 第五根：量 ÷ 幅度 6 是最近 3 根（5、0、6）里最高 → 绿
      '#5bd36b',
      // 第六根：量 × 幅度最高但收在中点下、收 > 开，两种高潮都不是；量 ÷ 幅度不是最高 → 蓝
      '#1e90ff',
    ])
  })

  it('V4 是最近 period 根的量加起来除以 period（开头不够也除以 period）', () => {
    const [, average] = run(bars, { lookBack: 3, period: 2 })
    expect(average.values).toEqual([5, 20, 25, 12.5, 8.5, 10])
    expect(average.color).toBe('#20b2aa')
  })

  it('最低量看最近 20 根（源码写死，不跟回看根数走）；颜色可改', () => {
    const flat = [bar(1, 2, 1, 1.2, 5), bar(1, 2, 1, 1.2, 9), bar(1, 3, 1, 1.2, 9)]
    // 第三根：量 9 不是最近 20 根里最低（5），不黄；量 × 幅度 18 最高、收在中点下、收 > 开 → 不是高潮；量 ÷ 幅度 4.5 不是最高 → 蓝
    expect(run(flat, { lookBack: 3, blue: '#123456' })[0].colors![2]).toBe('#123456')
    expect(studyDef('vsa-better-volume')!.overlay).toBe(false)
  })
})

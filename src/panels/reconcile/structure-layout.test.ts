// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { StructureBar } from './reconcile-model'
import { layoutColumns } from './structure-layout'

const bars: StructureBar[] = [
  { id: 'arrival', kind: 'total', value: '1000' },
  { id: 'slippage', kind: 'step', value: '-100' },
  { id: 'fees', kind: 'step', value: '-50' },
  { id: 'funding', kind: 'unavailable', reason: 'not-implemented' },
  { id: 'take-home', kind: 'total', value: '850' },
  { id: 'floating', kind: 'floating', value: null },
]

describe('盈亏结构图的版面', () => {
  it('瀑布一级接一级：滑点从 1000 落到 900，手续费从 900 落到 850；未实装的不画柱子', () => {
    const cols = layoutColumns(bars, { kind: 'ok' })
    expect(cols.map((c) => c.id)).toEqual([
      'arrival',
      'slippage',
      'fees',
      'funding',
      'take-home',
      'floating',
      'mismatch',
      'actual',
    ])
    expect(cols[0].box).toEqual({ top: 0, height: 100 })
    expect(cols[1].box).toEqual({ top: 0, height: 10 })
    expect(cols[2].box).toEqual({ top: 10, height: 5 })
    expect(cols[3]).toMatchObject({ box: null, note: 'not-implemented' })
    expect(cols[6].box).toBeNull()
  })
  it('对不上：「没对上」画成斜纹的柱子，比别的小几个数量级也至少有一截看得见', () => {
    const cols = layoutColumns(bars, { kind: 'diff', amount: '0.42', count: 1 })
    expect(cols[6]).toMatchObject({ id: 'mismatch', tone: 'hatch', value: '0.42' })
    expect(cols[6].box!.height).toBeGreaterThanOrEqual(4)
  })
  it('对不上但金额算不出：照样画一截斜纹，不写数', () => {
    const cols = layoutColumns(bars, { kind: 'diff', amount: null, count: 1 })
    expect(cols[6]).toMatchObject({ tone: 'hatch', value: null })
    expect(cols[6].box).not.toBeNull()
  })
  it('没有按下单价（外部下单）：各步骤各自从 0 起，不接成一串', () => {
    const cols = layoutColumns([{ id: 'arrival', kind: 'unavailable', reason: 'no-arrival' }, ...bars.slice(1)], {
      kind: 'ok',
    })
    expect(cols[0]).toMatchObject({ id: 'arrival', box: null, note: 'no-arrival' })
    // 滑点与手续费都从 0 起往下，不是 1000 → 900 → 850
    expect(cols[1].box!.top).toBe(cols[2].box!.top)
  })
})

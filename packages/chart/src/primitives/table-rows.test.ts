// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_OPTIONS, type Bar } from '../model/types'
import type { StudyTable, TableRow } from '../studies/types'
import type { PrimitiveScope } from './primitive'
import { moveRow, tableRowsPrimitive } from './table-rows'

const row = (key: string, title: string): TableRow => ({
  key,
  title,
  values: [1],
  weights: [1],
  tones: [0],
  max: 1,
  format: 'volume',
})
const TABLE: StudyTable = {
  rows: [row('delta', 'Delta'), row('sessionDelta', 'Session Delta'), row('volume', 'Volume')],
  scale: 'all',
  align: 'left',
  headers: 'always',
  order: 'rowOrder',
}

// 记录型画布：量字宽按每个字 6px。
function scope(): { scope: PrimitiveScope; calls: { op: string; args: unknown[] }[] } {
  const calls: { op: string; args: unknown[] }[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  const bars: Bar[] = [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }]
  return {
    calls,
    scope: {
      ctx,
      dpr: 1,
      width: 400,
      height: 90,
      bars,
      visible: { from: 0, to: 0 },
      barSpacing: 40,
      options: DEFAULT_OPTIONS,
      precision: 1,
      now: 0,
      x: () => 200,
      y: () => 0,
      logicalAt: () => 0,
      priceAt: () => 0,
      column: () => 200,
      format: String,
      overlayValues: () => [],
      legend: null,
      studyShapes: () => [],
      studyBadges: () => [],
    },
  }
}

describe('表格行的拖动排序（照 ATAS Cluster Statistics）', () => {
  it('挪一行：往下、往上、拖回原处', () => {
    expect(moveRow(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveRow(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveRow(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c'])
  })

  it('只在行名一列上能拖；拖到别的行松手，把新的先后交出去', () => {
    const got: string[][] = []
    const primitive = tableRowsPrimitive(
      'cs',
      () => TABLE,
      (keys) => got.push(keys),
    )
    const { scope: view } = scope()
    primitive.draw!(view)
    // 行名列宽 = 最宽的「Session Delta」13 字 × 6 + 10 = 88；三行各 30px。
    expect(primitive.hitTest!(100, 10)).toBeNull()
    const hit = primitive.hitTest!(20, 75)!
    expect(hit.cursor).toBe('grab')
    hit.drag!.move(20, 40)
    hit.drag!.move(20, 5)
    hit.drag!.end()
    expect(got).toEqual([['volume', 'delta', 'sessionDelta']])
  })

  it('拖回原处、按 Esc 都不改', () => {
    const got: string[][] = []
    const primitive = tableRowsPrimitive(
      'cs',
      () => TABLE,
      (keys) => got.push(keys),
    )
    primitive.draw!(scope().scope)
    const back = primitive.hitTest!(20, 45)!
    back.drag!.move(20, 70)
    back.drag!.move(20, 50)
    back.drag!.end()
    const cancelled = primitive.hitTest!(20, 45)!
    cancelled.drag!.move(20, 80)
    cancelled.drag!.cancel()
    expect(got).toEqual([])
  })

  it('数据刚变、指标还没重算时按上一帧画着的表格命中；隐藏了就不能拖', () => {
    let current: StudyTable | null | undefined = TABLE
    const primitive = tableRowsPrimitive(
      'cs',
      () => current,
      () => {},
    )
    primitive.draw!(scope().scope)
    current = undefined
    primitive.draw!(scope().scope)
    expect(primitive.hitTest!(20, 10)).not.toBeNull()
    current = null
    primitive.draw!(scope().scope)
    expect(primitive.hitTest!(20, 10)).toBeNull()
  })

  it('拖动中：被拖的行名跟着指针走、描框，落点画一条线；表格没给 order 时不能拖', () => {
    const primitive = tableRowsPrimitive(
      'cs',
      () => TABLE,
      () => {},
    )
    primitive.draw!(scope().scope)
    primitive.hitTest!(20, 10)!.drag!.move(20, 70)
    const { scope: view, calls } = scope()
    primitive.draw!(view)
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toEqual(['Delta'])
    expect(calls.some((call) => call.op === 'strokeRect')).toBe(true)
    // 往下拖到最后一行：落点在最后一行的下沿（90），线限在表格里
    const lines = calls.filter((call) => call.op === 'fillRect').map((call) => call.args as number[])
    expect(lines.some(([, y, , h]) => y === 88 && h === 2)).toBe(true)
    const fixed = tableRowsPrimitive(
      'cs',
      () => ({ ...TABLE, order: undefined }),
      () => {},
    )
    fixed.draw!(scope().scope)
    expect(fixed.hitTest!(20, 10)).toBeNull()
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Drawing } from '../types'
import { sceneArrowMark } from '../scene/markers'
import { arrowMarkDir, arrowMarkTextBox } from './arrow-mark'
import { hitTestKind } from './hit-tests'

// 箭头标记四个方向（#690）：文字框摆在箭身一侧、离箭尖 20px；命中是 22 × 19.5 的箭身矩形加文字框。
// 节点环境没有 DOM：量字用桩，每个字符 7px。

const drawing = (kind: Drawing['kind'], text?: string) =>
  ({
    id: 'a',
    kind,
    points: [{ time: 1, price: 1 }],
    style: { color: '#089981', fontSize: 15 },
    text,
  }) as unknown as Drawing

const C = { x: 100, y: 100 }
const hit = (kind: Drawing['kind'], x: number, y: number) =>
  hitTestKind(drawing(kind), [C], { x, y }, 800, 400, null, false)

beforeEach(() => {
  vi.stubGlobal('document', {
    body: {},
    createElement: () => ({ getContext: () => ({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) }) }),
  })
  vi.stubGlobal('getComputedStyle', () => ({ fontFamily: 'sans-serif' }))
})
afterEach(() => vi.unstubAllGlobals())

describe('箭头标记的文字框', () => {
  it('方向由 kind 定', () => {
    expect(['up', 'down', 'left', 'right'].map((d) => arrowMarkDir(`arrow-mark-${d}` as Drawing['kind']))).toEqual([
      'up',
      'down',
      'left',
      'right',
    ])
    expect(arrowMarkDir('price-label')).toBeNull()
  })

  it('左箭头：框在点右边 20px，纵向以点居中', () => {
    const box = arrowMarkTextBox(drawing('arrow-mark-left', 'ab'), C)!
    expect(box.left).toBe(120)
    expect(box.top + box.height / 2).toBeCloseTo(100)
  })

  it('右箭头：框的右缘在点左边 20px，纵向以点居中', () => {
    const box = arrowMarkTextBox(drawing('arrow-mark-right', 'ab'), C)!
    expect(box.left + box.width).toBe(80)
    expect(box.top + box.height / 2).toBeCloseTo(100)
  })

  it('上、下箭头不变：框横向以点居中，上箭头在下方 20px，下箭头在上方 20px', () => {
    const up = arrowMarkTextBox(drawing('arrow-mark-up', 'ab'), C)!
    expect(up.top).toBe(120)
    expect(up.left + up.width / 2).toBe(100)
    const down = arrowMarkTextBox(drawing('arrow-mark-down', 'ab'), C)!
    expect(down.top + down.height).toBe(80)
  })
})

describe('箭头标记的画法', () => {
  const path = (kind: 'up' | 'down' | 'left' | 'right') => {
    const item = sceneArrowMark(
      drawing(`arrow-mark-${kind}` as Drawing['kind']),
      [C],
      false,
      { color: '#089981', width: 2, lineStyle: 'solid' },
      kind,
    )[0]
    return item.t === 'path' ? item.d : ''
  }
  it('四个方向的箭身各占一侧，箭尖都在锚点', () => {
    const nums = (d: string) => d.match(/-?\d+(\.\d+)?/g)!.map(Number)
    for (const k of ['up', 'down', 'left', 'right'] as const) expect(nums(path(k)).slice(0, 2)).toEqual([100, 100])
    const xs = (k: 'left' | 'right') => nums(path(k)).filter((_, i) => i % 2 === 0)
    const ys = (k: 'up' | 'down') => nums(path(k)).filter((_, i) => i % 2 === 1)
    expect(Math.max(...xs('left'))).toBe(122) // 箭尖朝左，箭身在右
    expect(Math.min(...xs('right'))).toBe(78)
    expect(Math.max(...ys('up'))).toBe(122)
    expect(Math.min(...ys('down'))).toBe(78)
    expect(new Set(['up', 'down', 'left', 'right'].map((k) => path(k as 'up'))).size).toBe(4)
  })

  it('有文字时文字居中在框里', () => {
    const scene = sceneArrowMark(
      drawing('arrow-mark-left', 'ab'),
      [C],
      false,
      { color: '#089981', width: 2, lineStyle: 'solid', fontSize: 15 },
      'left',
    )
    const text = scene.find((i) => i.t === 'text')
    const box = arrowMarkTextBox(drawing('arrow-mark-left', 'ab'), C)!
    expect(text && 'x' in text ? text.x : NaN).toBe(box.left + box.width / 2)
  })
})

describe('箭头标记的命中', () => {
  it('左箭头：箭身在点右侧，左侧不中', () => {
    expect(hit('arrow-mark-left', 118, 100)).toEqual({ hit: 'body' })
    expect(hit('arrow-mark-left', 82, 100)).toBeNull()
    expect(hit('arrow-mark-left', 115, 130)).toBeNull()
  })
  it('右箭头：箭身在点左侧，右侧不中', () => {
    expect(hit('arrow-mark-right', 82, 100)).toEqual({ hit: 'body' })
    expect(hit('arrow-mark-right', 118, 100)).toBeNull()
  })
  it('文字框也命中', () => {
    const d = drawing('arrow-mark-left', 'abcd')
    const box = arrowMarkTextBox(d, C)!
    expect(hitTestKind(d, [C], { x: box.left + 2, y: 100 }, 800, 400, null, false)).toEqual({ hit: 'body' })
  })
})

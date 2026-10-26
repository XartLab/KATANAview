// SPDX-License-Identifier: AGPL-3.0-only
import { DRAWING_HIT, drawingLayer, parseDrawings, type Drawing } from '@katanaview/chart'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  attachDrawingLayer,
  detachDrawingLayer,
  drawingOfHit,
  liveDrawings,
  patchStyle,
  removeDrawingAtHit,
  selectedDrawingIds,
} from './chart-drawings'

// 编辑条多选批量改样式、鼠标中键删画图（#693）：改动换进绘图层，并经挂层时给的 keep（面板的 drawings 动作）存一回。

const line = (id: string, extra: Record<string, unknown> = {}): Drawing =>
  parseDrawings([
    {
      id,
      kind: 'trend-line',
      points: [
        { time: 1000, price: 100 },
        { time: 2000, price: 110 },
      ],
      style: { color: '#2962ff', width: 2 },
      ...extra,
    },
  ])[0]

let unmount: (() => void) | null = null
afterEach(() => unmount?.())

function setup(panel: string, list: Drawing[]) {
  const layer = drawingLayer({ onChange: () => {}, onToolDone: () => {}, timeZone: () => 'UTC' })
  layer.setDrawings(list)
  const kept: (readonly Drawing[])[] = []
  attachDrawingLayer(panel, layer, (drawings) => kept.push(drawings))
  unmount = () => detachDrawingLayer(panel, layer)
  return { layer, kept }
}

describe('patchStyle 批量', () => {
  it('给的几个一起改、只存一回，别的不动', () => {
    const { kept } = setup('p1', [line('a'), line('b'), line('c')])
    patchStyle('p1', ['a', 'c'], (d) => ({ ...d.style, color: '#f23645' }))
    expect(liveDrawings('p1').map((d) => d.style.color)).toEqual(['#f23645', '#2962ff', '#f23645'])
    expect(kept).toHaveLength(1)
    expect(kept[0].map((d) => d.style.color)).toEqual(['#f23645', '#2962ff', '#f23645'])
  })

  it('next 拿到的是绘图层里最新的那个绘图', () => {
    setup('p2', [
      line('a', { style: { color: '#2962ff', width: 1 } }),
      line('b', { style: { color: '#2962ff', width: 3 } }),
    ])
    patchStyle('p2', ['a', 'b'], (d) => ({ ...d.style, width: (d.style.width ?? 0) + 1 }))
    expect(liveDrawings('p2').map((d) => d.style.width)).toEqual([2, 4])
  })
})

describe('selectedDrawingIds', () => {
  it('多选给全部；选中没变时是同一个数组（当快照用）', () => {
    const { layer } = setup('p3', [line('a'), line('b')])
    expect(selectedDrawingIds('p3')).toEqual([])
    layer.select(['a', 'b'])
    const first = selectedDrawingIds('p3')
    expect(first).toEqual(['a', 'b'])
    expect(selectedDrawingIds('p3')).toBe(first)
    expect(selectedDrawingIds('nope')).toEqual([])
  })
})

describe('中键删画图', () => {
  it('命中测试的 id 对到绘图；落点、框选、别的东西不是', () => {
    expect(drawingOfHit(`${DRAWING_HIT}a`)).toBe('a')
    expect(drawingOfHit(`${DRAWING_HIT}place`)).toBeNull()
    expect(drawingOfHit('alert:1')).toBeNull()
    expect(drawingOfHit(null)).toBeNull()
  })

  it('只删点中的那个（选中了几个也一样），存一回', () => {
    const { layer, kept } = setup('p4', [line('a'), line('b')])
    layer.select(['a', 'b'])
    expect(removeDrawingAtHit('p4', `${DRAWING_HIT}a`)).toBe(true)
    expect(liveDrawings('p4').map((d) => d.id)).toEqual(['b'])
    expect(kept.at(-1)?.map((d) => d.id)).toEqual(['b'])
  })

  it('锁定的、开着锁定全部时、没点在绘图上都不删', () => {
    const { kept } = setup('p5', [line('a', { locked: true }), line('b')])
    expect(removeDrawingAtHit('p5', `${DRAWING_HIT}a`)).toBe(false)
    expect(removeDrawingAtHit('p5', `${DRAWING_HIT}b`, true)).toBe(false)
    expect(removeDrawingAtHit('p5', null)).toBe(false)
    expect(removeDrawingAtHit('p5', `${DRAWING_HIT}place`)).toBe(false)
    expect(removeDrawingAtHit('p5', `${DRAWING_HIT}gone`)).toBe(false)
    expect(liveDrawings('p5').map((d) => d.id)).toEqual(['a', 'b'])
    expect(kept).toHaveLength(0)
  })
})

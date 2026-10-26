// SPDX-License-Identifier: AGPL-3.0-only
import { drawingLayer, parseDrawings, type Drawing } from '@katanaview/chart'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  attachDrawingLayer,
  cloneDrawings,
  copySelected,
  detachDrawingLayer,
  liveDrawings,
  pasteClipboard,
  selectedDrawings,
} from './chart-drawings'
import { cloneAsNew, copyDrawings, pasteAllAsNew } from './drawing-clipboard'

const line = (id: string, extra: Record<string, unknown> = {}): Drawing =>
  parseDrawings([
    {
      id,
      kind: 'trend-line',
      points: [
        { time: 1000, price: 100 },
        { time: 2000, price: 110 },
      ],
      style: { color: '#f23645', lineWidth: 3 },
      ...extra,
    },
  ])[0]

/** 挂一个真实的绘图层（不挂到图上，只用它的数据接口），返回存档回调收到的最后一份。 */
function mount(panel: string, list: Drawing[]) {
  const layer = drawingLayer({ onChange: () => {}, onToolDone: () => {}, timeZone: () => 'UTC' })
  layer.setDrawings(list)
  const saved: { last: readonly Drawing[] | null } = { last: null }
  attachDrawingLayer(panel, layer, (drawings) => (saved.last = drawings))
  return { layer, saved, unmount: () => detachDrawingLayer(panel, layer) }
}

describe('绘图剪贴板（照 OpenTrader 的 clipboard.ts）', () => {
  it('粘贴出来的没有 id，也不带锁定、隐藏、按周期显示、所属窗格；数据坐标和样式原样', () => {
    copyDrawings([line('a', { locked: true, hidden: true, visibility: { minutes: false }, owner: 'x' })])
    const [pasted] = pasteAllAsNew() as unknown as Record<string, unknown>[]
    expect(pasted).not.toHaveProperty('id')
    expect(pasted).not.toHaveProperty('locked')
    expect(pasted).not.toHaveProperty('hidden')
    expect(pasted).not.toHaveProperty('visibility')
    expect(pasted).not.toHaveProperty('owner')
    expect(pasted.points).toEqual([
      { time: 1000, price: 100 },
      { time: 2000, price: 110 },
    ])
    expect(pasted.style).toMatchObject({ color: '#f23645', lineWidth: 3 })
  })

  it('再复制就换掉原来的；空组不动剪贴板', () => {
    copyDrawings([line('a')])
    copyDrawings([line('b'), line('c')])
    expect(pasteAllAsNew()).toHaveLength(2)
    copyDrawings([])
    expect(pasteAllAsNew()).toHaveLength(2)
  })

  it('复制时存一份快照：之后改了原图，粘贴的还是复制那一刻的', () => {
    const source = line('a')
    copyDrawings([source])
    source.points[0] = { time: 1, price: 1 }
    expect((pasteAllAsNew()[0] as unknown as Drawing).points[0]).toEqual({ time: 1000, price: 100 })
  })

  it('克隆把每个点的价格抬高 0.5%，低价币也错得开', () => {
    const [clone] = cloneAsNew([
      line('a', {
        points: [
          { time: 1000, price: 0.00002 },
          { time: 2000, price: 0.00004 },
        ],
      }),
    ]) as unknown as Drawing[]
    expect(clone.points[0].price).toBeCloseTo(0.00002 * 1.005, 10)
    expect(clone.points[0].price).toBeGreaterThan(0.00002)
    expect(clone.points[0].time).toBe(1000)
  })
})

describe('图上的复制、粘贴、克隆', () => {
  let unmount: (() => void) | null = null
  afterEach(() => unmount?.())

  it('没选中的时候复制、克隆什么也不做（按键留给浏览器）', () => {
    const m = mount('p1', [line('a')])
    unmount = m.unmount
    expect(copySelected('p1')).toBe(false)
    expect(cloneDrawings('p1')).toBe(false)
    expect(liveDrawings('p1')).toHaveLength(1)
  })

  it('克隆多一个绘图、存档收到、克隆出来的是选中的，原来的还在', () => {
    const m = mount('p2', [line('a'), line('b')])
    unmount = m.unmount
    m.layer.select('a')
    expect(cloneDrawings('p2')).toBe(true)
    const list = liveDrawings('p2')
    expect(list).toHaveLength(3)
    expect(m.saved.last).toHaveLength(3)
    const clone = list[2]
    expect(clone.id).not.toBe('a')
    expect(clone.points[0].price).toBeCloseTo(100 * 1.005)
    expect(selectedDrawings('p2').map((d) => d.id)).toEqual([clone.id])
  })

  it('复制再粘贴：多一个、同样的坐标；可以粘贴到另一张图', () => {
    const from = mount('p3', [line('a')])
    const to = mount('p4', [])
    unmount = () => {
      from.unmount()
      to.unmount()
    }
    from.layer.select('a')
    expect(copySelected('p3')).toBe(true)
    expect(pasteClipboard('p3')).toBe(true)
    expect(liveDrawings('p3')).toHaveLength(2)
    expect(pasteClipboard('p4')).toBe(true)
    expect(liveDrawings('p4')).toHaveLength(1)
    expect(liveDrawings('p4')[0].points).toEqual(liveDrawings('p3')[0].points)
    expect(to.saved.last).toHaveLength(1)
  })

  it('多选复制、粘贴整组，粘贴出来的整组选中', () => {
    const m = mount('p5', [line('a'), line('b'), line('c')])
    unmount = m.unmount
    m.layer.select(['a', 'c'])
    copySelected('p5')
    pasteClipboard('p5')
    expect(liveDrawings('p5')).toHaveLength(5)
    expect(selectedDrawings('p5')).toHaveLength(2)
  })
})

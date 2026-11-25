// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { NOTE_SIZE, noteSkeleton, viewportCenter } from './whiteboard-scene'

describe('品种便签贴在视口中心（#2271）', () => {
  it('视口中心 = 画布中点按缩放换成场景坐标再减滚动偏移', () => {
    expect(viewportCenter({ scrollX: 0, scrollY: 0, zoom: 1, width: 1000, height: 600 })).toEqual({ x: 500, y: 300 })
    // 往右下拖了画布：scroll 是正的，视口看到的场景在左上
    expect(viewportCenter({ scrollX: 200, scrollY: -100, zoom: 1, width: 1000, height: 600 })).toEqual({
      x: 300,
      y: 400,
    })
    expect(viewportCenter({ scrollX: 0, scrollY: 0, zoom: 2, width: 1000, height: 600 })).toEqual({ x: 250, y: 150 })
  })

  it('便签的中心就是视口中心，不管画布里已有什么、拖到了哪', () => {
    const center = viewportCenter({ scrollX: -4000, scrollY: 2500, zoom: 0.5, width: 800, height: 400 })
    const note = noteSkeleton('A.XSHG', center)
    expect(note.x + note.width / 2).toBeCloseTo(center.x)
    expect(note.y + note.height / 2).toBeCloseTo(center.y)
    expect(note.width).toBe(NOTE_SIZE.width)
    expect(note.label.text).toBe('A.XSHG')
  })

  it('整块便签都在视口里（视口比便签大时）', () => {
    const view = { scrollX: 123, scrollY: -456, zoom: 1.5, width: 900, height: 500 }
    const center = viewportCenter(view)
    const note = noteSkeleton('x', center)
    const left = -view.scrollX
    const top = -view.scrollY
    expect(note.x).toBeGreaterThanOrEqual(left)
    expect(note.y).toBeGreaterThanOrEqual(top)
    expect(note.x + note.width).toBeLessThanOrEqual(left + view.width / view.zoom)
    expect(note.y + note.height).toBeLessThanOrEqual(top + view.height / view.zoom)
  })
})

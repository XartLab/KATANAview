import { describe, expect, it } from 'vite-plus/test'
import { layoutPanes, MIN_PANE_HEIGHT, paneAt, resizePanes, separatorAt } from './panes'

describe('窗格布局', () => {
  it('按伸缩系数分高度，分隔线 1px，总高不变', () => {
    const boxes = layoutPanes([3, 1], 401)
    expect(boxes).toEqual([
      { top: 0, height: 300 },
      { top: 301, height: 100 },
    ])
  })

  it('每格至少 30px，放不下时按比例压缩', () => {
    const boxes = layoutPanes([10, 0.1, 0.1], 302)
    expect(boxes.slice(1).map((box) => box.height)).toEqual([MIN_PANE_HEIGHT, MIN_PANE_HEIGHT])
    expect(boxes[0].height).toBe(302 - 2 - 60)
    const tight = layoutPanes([1, 1, 1], 62)
    expect(tight.map((box) => box.height)).toEqual([20, 20, 20])
  })

  it('拖分隔线只在相邻两格之间挪高度，夹在最小高度', () => {
    const next = resizePanes([3, 1, 1], [300, 100, 100], 0, 50)
    expect(next[0] + next[1]).toBeCloseTo(4)
    expect(next[2]).toBe(1)
    expect(layoutPanes(next, 502).map((box) => box.height)).toEqual([350, 50, 100])
    const clamped = resizePanes([3, 1], [300, 100], 0, 500)
    expect(layoutPanes(clamped, 401)[1].height).toBe(MIN_PANE_HEIGHT)
  })

  it('命中：格内返回序号，分隔线 ±4px', () => {
    const boxes = layoutPanes([3, 1], 401)
    expect(paneAt(boxes, 10)).toBe(0)
    expect(paneAt(boxes, 300.5)).toBe(-1)
    expect(paneAt(boxes, 350)).toBe(1)
    expect(separatorAt(boxes, 303)).toBe(0)
    expect(separatorAt(boxes, 290)).toBe(-1)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { placeTip } from './hover-tip'

// 悬停牌摆在哪（primitives/hover-tip.ts）。坐标都是窗格内的 CSS 像素。

const area = { width: 400, height: 300 }
/** 时间轴标记的外框：主图最下面那条 18px 的带里。 */
const mark = { left: 190, top: 284, right: 210, bottom: 298 }
const size = { width: 120, height: 80 }
const overlaps = (
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const boxOf = (at: { left: number; top: number }) => ({
  left: at.left,
  top: at.top,
  right: at.left + size.width,
  bottom: at.top + size.height,
})

describe('placeTip', () => {
  it('没有遮挡：贴在标记上方，水平对着标记中线', () => {
    expect(placeTip(mark, size, area, [])).toEqual({ left: 140, top: 284 - 6 - 80 })
  })

  it('导航按钮组（时间轴上方 12px、高 32px）压着上方那处：挪到按钮组上面，不压按钮组也不压标记', () => {
    const nav = { left: 130, top: 300 - 12 - 32, right: 270, bottom: 300 - 12 }
    const at = placeTip(mark, size, area, [nav])
    expect(overlaps(boxOf(at), nav)).toBe(false)
    expect(overlaps(boxOf(at), mark)).toBe(false)
    expect(at.top).toBe(nav.top - 6 - 80)
  })

  it('遮挡在旁边、不跟牌左右相交：照旧贴在标记上方', () => {
    const away = { left: 300, top: 250, right: 340, bottom: 280 }
    expect(placeTip(mark, size, area, [away]).top).toBe(284 - 6 - 80)
  })

  it('牌比窗格宽时左边至少留 2px', () => {
    expect(placeTip(mark, { width: 500, height: 40 }, area, []).left).toBe(2)
  })
})

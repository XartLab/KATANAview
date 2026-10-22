// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { placeLabel } from './maxima-labels'

const label = { left: 100, level: 15, width: 60, height: 20 }
const legend = { left: 8, top: 4, right: 400, bottom: 22 }

describe('极值标注的位置', () => {
  it('没有图例、或没压到图例：框的竖直中线对着引线，跟以前一样', () => {
    expect(placeLabel(label, null, 2)).toEqual({ left: 100, top: 5, centerY: 15 })
    // 框在图例的右边、在图例的下面，都没压到。
    expect(placeLabel({ ...label, left: 420 }, legend, 2).top).toBe(5)
    expect(placeLabel({ ...label, level: 80 }, legend, 2)).toEqual({ left: 100, top: 70, centerY: 80 })
  })

  it('压到图例：整个框挪到图例下面空一个间距，引线连到挪后的框中线', () => {
    expect(placeLabel(label, legend, 2)).toEqual({ left: 100, top: 24, centerY: 34 })
  })

  it('刚好贴着图例的边不算压到', () => {
    expect(placeLabel({ ...label, level: 32 }, legend, 2).top).toBe(22)
    expect(placeLabel({ ...label, left: 400 }, legend, 2).top).toBe(5)
  })
})

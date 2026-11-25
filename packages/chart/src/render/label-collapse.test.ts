// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { labelsShown } from './label-collapse'

const box = (left: number, width: number, top = 0, height = 10) => ({
  left,
  right: left + width,
  top,
  bottom: top + height,
})

describe('标记文字密集时收起（#1124 的规则，#1132 用在气泡上）', () => {
  it('两段字相距不到字宽：框相交，都不写；相距够：都写', () => {
    expect(labelsShown([box(0, 20), box(15, 20)])).toEqual([false, false])
    expect(labelsShown([box(0, 20), box(25, 20)])).toEqual([true, true])
  })

  it('边贴着不算相交；上下错开的不算；没字的（null）不参与；只收相交的那几个', () => {
    expect(labelsShown([box(0, 20), box(20, 20)])).toEqual([true, true])
    expect(labelsShown([box(0, 20, 0), box(5, 20, 12)])).toEqual([true, true])
    expect(labelsShown([box(0, 20), null, box(10, 20), box(100, 20)])).toEqual([false, false, false, true])
  })

  it('不按左边的先后给也一样（内部按左边排序）', () => {
    expect(labelsShown([box(100, 20), box(10, 20), box(0, 20)])).toEqual([true, false, false])
  })
})

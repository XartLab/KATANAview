// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { AA, contrast, legibleInk, parseColor } from './legible-ink'

const ratio = (a: string, b: string) => contrast(parseColor(a)!, parseColor(b)!)

describe('legibleInk（画布文字按底色选字色，#473）', () => {
  it('对比度本来就够的，首选色原样用', () => {
    expect(legibleInk('#ede6d6', [[20, 19, 17]])).toBe('#ede6d6')
  })

  it('黄条上的浅字（1.56:1）、绿条上的浅字（3.21:1）都调到 ≥ 4.5:1', () => {
    expect(ratio('#ede6d6', '#fde725')).toBeLessThan(2)
    for (const bar of ['#fde725', '#5ec962']) {
      const ink = legibleInk('#ede6d6', [parseColor(bar)!])!
      expect(ratio(ink, bar), bar).toBeGreaterThanOrEqual(AA)
    }
  })

  it('不够时往白或黑调到刚好够，保留色相：偏蓝的字调完还是偏蓝', () => {
    const [r, , b] = parseColor(legibleInk('#3c86d8', [[44, 56, 54]])!)!
    expect(b).toBeGreaterThan(r)
  })

  it('一亮一暗两个底色（色条只盖住字的一部分）白与黑都不行，返回 null', () => {
    expect(legibleInk('#ede6d6', [parseColor('#fde725')!, parseColor('#141311')!])).toBeNull()
  })

  it('任何单个底色都有解：纯白与纯黑里总有一个 ≥ 4.5:1', () => {
    for (let r = 0; r < 256; r += 17)
      for (let g = 0; g < 256; g += 17)
        for (let b = 0; b < 256; b += 17) {
          const ink = legibleInk('#8f887a', [[r, g, b]])
          expect(ink, `${r},${g},${b}`).not.toBeNull()
          expect(contrast(parseColor(ink!)!, [r, g, b])).toBeGreaterThanOrEqual(AA)
        }
  })

  it('认 #rgb、#rrggbb 与 rgb() / rgba()，认不出来的是 null', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255])
    expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3])
    expect(parseColor('transparent')).toBeNull()
  })
})

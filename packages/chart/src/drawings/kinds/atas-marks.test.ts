// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Coords } from '../coords'
import type { Drawing } from '../types'
import { markPriceText, markText } from './atas-marks'

const coords = (pip: number) => ({ pipSize: () => pip }) as unknown as Coords
const drawing = (kind: Drawing['kind'], price: number, text?: string) =>
  ({ id: 'a', kind, points: [{ time: 1, price }], style: {}, text }) as unknown as Drawing

describe('标记的文字', () => {
  it('价格签写落点的价格，小数位跟最小跳动单位', () => {
    expect(markPriceText(97142.345, coords(0.1))).toBe('97142.3')
    expect(markPriceText(1.23456, coords(0.0001))).toBe('1.2346')
    expect(markText(drawing('marker-price-right', 97054.4), coords(0.1))).toBe('97054.4')
    expect(markText(drawing('marker-price-left', 95933), coords(0.01))).toBe('95933.00')
  })

  it('标签写 text，没写过是默认字', () => {
    expect(markText(drawing('marker-label', 1, 'hello'), null)).toBe('hello')
    expect(markText(drawing('marker-label', 1), null)).toBe('Label')
  })
})

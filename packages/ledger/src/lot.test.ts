// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { floorLot } from './lot.ts'
import { dec } from './num.ts'

const lot = (want: number, step: number, min: number, holding?: number) =>
  floorLot(
    dec(String(want)),
    dec(String(step)),
    dec(String(min)),
    holding === undefined ? undefined : dec(String(holding)),
  ).toNumber()

describe('一手的取整（深交所 3.3.8、上交所科创板）', () => {
  it.each([
    [99, 0],
    [100, 100],
    [250, 200],
  ])('主板买 %i 股 → %i', (want, qty) => expect(lot(want, 100, 100)).toBe(qty))

  it.each([
    [150, 0],
    [200, 200],
    [201, 201],
  ])('科创板买 %i 股 → %i', (want, qty) => expect(lot(want, 1, 200)).toBe(qty))

  it.each([
    [350, 350, 350],
    [150, 350, 150],
    [120, 350, 100],
    [50, 350, 50],
    [49, 350, 0],
    [150, 150, 150],
    [80, 50, 50],
    [1000, 150, 1000],
  ])('主板卖 %i 股、持仓 %i → %i', (want, holding, qty) => expect(lot(want, 100, 100, holding)).toBe(qty))

  it.each([
    [150, 150, 150],
    [150, 350, 0],
    [201, 350, 201],
  ])('科创板卖 %i 股、持仓 %i → %i', (want, holding, qty) => expect(lot(want, 1, 200, holding)).toBe(qty))
})

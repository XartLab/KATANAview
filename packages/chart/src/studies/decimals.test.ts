// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { decimalPlaces } from './decimals'

describe('decimalPlaces：一个数实际写出来有几位小数', () => {
  it('常见最小价位', () => {
    expect([1, 0.5, 0.25, 0.125, 0.01, 0.00001].map(decimalPlaces)).toEqual([0, 1, 2, 3, 2, 5])
  })

  it('八位小数的最小价位不被当成整数（1e-8 → 8，0.00000123 → 8）', () => {
    expect(decimalPlaces(1e-8)).toBe(8)
    expect(decimalPlaces(0.00000123)).toBe(8)
    expect(decimalPlaces(5e-7)).toBe(7)
  })

  it('0 与整数价是 0 位', () => {
    expect([0, 100, 95979].map(decimalPlaces)).toEqual([0, 0, 0])
  })
})

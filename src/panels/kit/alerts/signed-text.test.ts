// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { withPlus } from './signed-text'

describe('Delta 的符号（#1673、#1646）', () => {
  it('正数前面加 +，负数与 0 不加', () => {
    expect(withPlus('3.00', 3)).toBe('+3.00')
    expect(withPlus('-6.00', -6)).toBe('-6.00')
    expect(withPlus('0', 0)).toBe('0')
  })

  it('正数但写出来是 0（四舍五入掉了）不加 +', () => {
    expect(withPlus('0.00', 0.001)).toBe('0.00')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { compareDecimal, engineAmountSchema, subtractDecimal } from './engine-amount.ts'

describe('上限金额', () => {
  it('是正的十进制字符串；负数、0、科学计数、数字类型都拒', () => {
    expect(engineAmountSchema.safeParse('100').success).toBe(true)
    for (const bad of ['0', '0.0', '-5', '1e3', 1000, undefined])
      expect(engineAmountSchema.safeParse(bad).success).toBe(false)
  })

  it('比较和减不经浮点', () => {
    expect(compareDecimal('0.1', '0.10')).toBe(0)
    expect(compareDecimal('-0.5', '0.1')).toBe(-1)
    expect(compareDecimal('10', '9.99')).toBe(1)
    expect(subtractDecimal('1', '1.25')).toBe('-0.25')
    expect(subtractDecimal('-0.336105', '23.1')).toBe('-23.436105')
    expect(subtractDecimal('0.3', '0.1')).toBe('0.2')
  })
})

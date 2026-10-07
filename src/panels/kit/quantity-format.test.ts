import { describe, expect, it } from 'vitest'
import { formatCount, formatQuantity } from './quantity-format'

describe('表格面板的数量写法', () => {
  it('自动：K 留 1 位、M 留 2 位；美元从 1,000 起缩写，币从 10,000 起', () => {
    expect(formatQuantity(30_000, 'usd')).toBe('$30.0K')
    expect(formatQuantity(2_400_000, 'usd')).toBe('$2.40M')
    expect(formatQuantity(1_234, 'base')).toBe('1,234')
    expect(formatQuantity(25_000, 'base')).toBe('25.0K')
    expect(formatQuantity(0.0123, 'base')).toBe('0.0123')
  })

  it('负数按绝对值写、前面加负号；零写 0', () => {
    expect(formatQuantity(-25_000, 'base')).toBe('-25.0K')
    expect(formatQuantity(-0.5, 'base')).toBe('-0.500')
    expect(formatQuantity(-1_234, 'base', { abbreviate: false, digits: 1 })).toBe('-1,234.0')
    expect(formatQuantity(0, 'base')).toBe('0')
  })

  it('个数是整数加千分位；缩写从 10,000 起', () => {
    expect(formatCount(9_876, true)).toBe('9,876')
    expect(formatCount(12_345, true)).toBe('12.3K')
    expect(formatCount(2_345_678, true)).toBe('2.35M')
    expect(formatCount(12_345, false)).toBe('12,345')
  })
})

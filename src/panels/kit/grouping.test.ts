import { describe, expect, it } from 'vitest'
import { defaultGrouping, groupSide, groupingOptions, priceDecimals } from './grouping'

describe('价位合并', () => {
  it('可选档位是最小变动价位的 1、2、5 倍数，到价格的 1% 为止；默认取最接近万分之一价格的那一档', () => {
    const options = groupingOptions(0.1, 93_860)
    expect(options.slice(0, 7)).toEqual([1, 2, 5, 10, 20, 50, 100])
    expect(options.at(-1)! * 0.1).toBeLessThanOrEqual(938.6)
    // OpenMarket 截图：BTC 93860 时默认 10 美元一档。
    expect(defaultGrouping(options, 0.1, 93_860) * 0.1).toBe(10)
    expect(defaultGrouping(groupingOptions(0.00001, 0.24), 0.00001, 0.24)).toBe(2)
  })

  it('价位小数位跟着档位走', () => {
    expect(priceDecimals(1, 1)).toBe(1)
    expect(priceDecimals(1, 5)).toBe(1)
    expect(priceDecimals(1, 10)).toBe(0)
    expect(priceDecimals(1, 100)).toBe(0)
    expect(priceDecimals(5, 20)).toBe(4)
  })

  it('合并：买单往下归、卖单往上归，同一档的量加起来', () => {
    const bids = groupSide(new Map([[93_859.9, 1], [93_855.0, 2], [93_850.0, 4]]), 0.1, 100, 'bid')
    expect([...bids]).toEqual([[9385, 7]])
    const asks = groupSide(new Map([[93_860.1, 1], [93_869.9, 2], [93_870.0, 4]]), 0.1, 100, 'ask')
    expect([...asks].sort()).toEqual([[9387, 7]])
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  FIELD_GROUPING_SHARE,
  defaultGrouping,
  groupSide,
  groupingOptions,
  priceDecimals,
  resolveGrouping,
} from './grouping'

describe('价位合并', () => {
  it('可选档位是最小变动价位的 1、2、5 倍数，到价格的 1% 为止；默认取最接近万分之一价格的那一档', () => {
    const options = groupingOptions(0.1, 93_860)
    expect(options.slice(0, 7)).toEqual([1, 2, 5, 10, 20, 50, 100])
    expect(options.at(-1)! * 0.1).toBeLessThanOrEqual(938.6)
    // OpenMarket 截图：BTC 93860 时默认 10 美元一档。
    expect(defaultGrouping(options, 0.1, 93_860) * 0.1).toBe(10)
    expect(defaultGrouping(groupingOptions(0.00001, 0.24), 0.00001, 0.24)).toBe(2)
  })

  it('价位小数位跟着档位走（一档是多少钱就显示到那一位）', () => {
    expect(priceDecimals(0.1, 1, 1)).toBe(1)
    expect(priceDecimals(0.1, 1, 5)).toBe(1)
    expect(priceDecimals(0.1, 1, 10)).toBe(0)
    expect(priceDecimals(0.1, 1, 100)).toBe(0)
    expect(priceDecimals(0.00001, 5, 20)).toBe(4)
    // 最小价位不是精度的最后一位：0.25（精度 2）一档 0.25、2 档 0.5、10 档 2.5、4 档 1。
    expect([1, 2, 10, 4].map((step) => priceDecimals(0.25, 2, step))).toEqual([2, 1, 1, 0])
  })

  it('最小价位 0.25（精度 2）时档位按 0.25 的倍数排，订单簿按 0.25 归档', () => {
    const { tick, options, step } = resolveGrouping(0.25, 5000, 0)
    expect(tick).toBe(0.25)
    expect(options.slice(0, 4)).toEqual([1, 2, 5, 10])
    // 万分之一价格是 0.5，即 2 个最小价位。
    expect(step).toBe(2)
    expect([
      ...groupSide(
        new Map([
          [5000.25, 1],
          [5000.5, 2],
          [5000.75, 4],
        ]),
        tick,
        1,
        'bid',
      ),
    ]).toEqual([
      [20001, 1],
      [20002, 2],
      [20003, 4],
    ])
  })

  it('合并：买单往下归、卖单往上归，同一档的量加起来', () => {
    const bids = groupSide(
      new Map([
        [93_859.9, 1],
        [93_855.0, 2],
        [93_850.0, 4],
      ]),
      0.1,
      100,
      'bid',
    )
    expect([...bids]).toEqual([[9385, 7]])
    const asks = groupSide(
      new Map([
        [93_860.1, 1],
        [93_869.9, 2],
        [93_870.0, 4],
      ]),
      0.1,
      100,
      'ask',
    )
    expect([...asks].sort((a, b) => a[0] - b[0])).toEqual([[9387, 7]])
  })

  it('成交量场自动时挑得比默认的粗：放宽后下拉里选得到，手选也不被当成自动', () => {
    // 审查的 A 股日线：价 24、最小价位 0.01，面板 150 高时自动挑 0.50（50 档），默认的可选档最粗只到 0.20。
    expect(Math.max(...groupingOptions(0.01, 24))).toBe(20)
    const wide = groupingOptions(0.01, 24, FIELD_GROUPING_SHARE)
    expect(wide).toContain(50)
    expect(wide.slice(0, groupingOptions(0.01, 24).length)).toEqual(groupingOptions(0.01, 24))
    expect(resolveGrouping(0.01, 24, 50, FIELD_GROUPING_SHARE).step).toBe(50)
    expect(resolveGrouping(0.01, 24, 50).options).not.toContain(50)
  })
})

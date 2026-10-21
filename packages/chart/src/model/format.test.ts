// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { formatTableValue, formatVolume } from './format'

describe('数字的写法', () => {
  it('成交量：大数缩写，小数按量级留位', () => {
    expect([0, 0.5, 1.234, 12.34, 123.4, 12_345, 123_456, 1_234_567].map(formatVolume)).toEqual([
      '0',
      '0.5',
      '1.23',
      '12.3',
      '123',
      '12.3K',
      '123K',
      '1.23M',
    ])
  })

  it('表格格子：百分比照 ATAS（不到 1 留一位小数，其余取整），时刻按时区写时:分:秒，秒数与笔数取整', () => {
    expect([42.6, -3.2, 0.44, -0.06].map((value) => formatTableValue(value, 'percent', 2, 'utc'))).toEqual([
      '43%',
      '-3%',
      '0.4%',
      '-0.1%',
    ])
    expect(formatTableValue(Date.UTC(2026, 9, 8, 9, 5, 7), 'time', 2, 'utc')).toBe('09:05:07')
    expect(formatTableValue(61.9, 'seconds', 2, 'utc')).toBe('61')
    expect(formatTableValue(12.5, 'price', 1, 'utc')).toBe('12.5')
    expect(formatTableValue(-12_345, 'volume', 1, 'utc')).toBe('-12.3K')
  })
})

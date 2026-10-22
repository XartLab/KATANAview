// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { formatRelativeTime, formatTableValue, formatVolume } from './format'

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

describe('相对时间', () => {
  const SECOND = 1000
  const MINUTE = 60 * SECOND
  const HOUR = 60 * MINUTE
  const DAY = 24 * HOUR

  it('只取最大的两个单位：天 + 小时、小时 + 分钟、分钟 + 秒，下面的单位向下取整', () => {
    expect(formatRelativeTime(5 * DAY + 8 * HOUR + 59 * MINUTE)).toBe('5 天 8 小时前')
    expect(formatRelativeTime(3 * HOUR + 25 * MINUTE + 59 * SECOND)).toBe('3 小时 25 分钟前')
    expect(formatRelativeTime(2 * MINUTE + 5 * SECOND + 999)).toBe('2 分钟 5 秒前')
  })

  it('满 30 天换成月，满一年换成年（一年 365 天、一个月 30 天），仍只取最大的两个单位', () => {
    expect(formatRelativeTime(29 * DAY + 5 * HOUR)).toBe('29 天 5 小时前')
    expect(formatRelativeTime(30 * DAY)).toBe('1 个月前')
    expect(formatRelativeTime(92 * DAY + 7 * HOUR)).toBe('3 个月 2 天前')
    expect(formatRelativeTime(364 * DAY)).toBe('11 个月前')
    expect(formatRelativeTime(365 * DAY)).toBe('1 年前')
    expect(formatRelativeTime((4 * 365 + 11 * 30 + 3) * DAY)).toBe('4 年 11 个月前')
    expect(formatRelativeTime(-(2 * 365 + 45) * DAY)).toBe('2 年 1 个月后')
  })

  it('小的那一个单位是 0 就不写', () => {
    expect(formatRelativeTime(5 * DAY)).toBe('5 天前')
    expect(formatRelativeTime(5 * DAY + 30 * MINUTE)).toBe('5 天前')
    expect(formatRelativeTime(4 * HOUR)).toBe('4 小时前')
    expect(formatRelativeTime(7 * MINUTE)).toBe('7 分钟前')
  })

  it('一分钟内写「刚刚」（含刚好 0）；满一分钟换成「1 分钟前」', () => {
    expect(formatRelativeTime(0)).toBe('刚刚')
    expect(formatRelativeTime(59_999)).toBe('刚刚')
    expect(formatRelativeTime(MINUTE)).toBe('1 分钟前')
    expect(formatRelativeTime(MINUTE + 1000)).toBe('1 分钟 1 秒前')
  })

  it('未来的时刻写「后」，一分钟内写「即将」', () => {
    expect(formatRelativeTime(-3 * HOUR)).toBe('3 小时后')
    expect(formatRelativeTime(-(2 * DAY + 6 * HOUR))).toBe('2 天 6 小时后')
    expect(formatRelativeTime(-30 * SECOND)).toBe('即将')
  })
})

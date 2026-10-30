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
  const ZH = 'zh-CN'

  it('只取最大的两个单位：天 + 小时、小时 + 分钟、分钟 + 秒，下面的单位向下取整', () => {
    expect(formatRelativeTime(5 * DAY + 8 * HOUR + 59 * MINUTE, ZH)).toBe('5天 8小时前')
    expect(formatRelativeTime(3 * HOUR + 25 * MINUTE + 59 * SECOND, ZH)).toBe('3小时 25分钟前')
    expect(formatRelativeTime(2 * MINUTE + 5 * SECOND + 999, ZH)).toBe('2分钟 5秒钟前')
    expect(formatRelativeTime(5 * DAY + 8 * HOUR + 59 * MINUTE, 'en-US')).toBe('5 days 8 hours ago')
    expect(formatRelativeTime(3 * HOUR + 25 * MINUTE + 59 * SECOND, 'en-US')).toBe('3 hours 25 minutes ago')
    expect(formatRelativeTime(2 * MINUTE + 5 * SECOND + 999, 'en-US')).toBe('2 minutes 5 seconds ago')
  })

  it('满 30 天换成月，满一年换成年（一年 365 天、一个月 30 天），仍只取最大的两个单位', () => {
    expect(formatRelativeTime(29 * DAY + 5 * HOUR, 'en-US')).toBe('29 days 5 hours ago')
    expect(formatRelativeTime(30 * DAY, 'en-US')).toBe('1 month ago')
    expect(formatRelativeTime(92 * DAY + 7 * HOUR, 'en-US')).toBe('3 months 2 days ago')
    expect(formatRelativeTime(364 * DAY, 'en-US')).toBe('11 months ago')
    expect(formatRelativeTime(365 * DAY, 'en-US')).toBe('1 year ago')
    expect(formatRelativeTime((4 * 365 + 11 * 30 + 3) * DAY, 'en-US')).toBe('4 years 11 months ago')
    expect(formatRelativeTime(-(2 * 365 + 45) * DAY, 'en-US')).toBe('in 2 years 1 month')
    expect(formatRelativeTime(92 * DAY + 7 * HOUR, ZH)).toBe('3个月 2天前')
    expect(formatRelativeTime((4 * 365 + 11 * 30 + 3) * DAY, ZH)).toBe('4年 11个月前')
    expect(formatRelativeTime(-(2 * 365 + 45) * DAY, ZH)).toBe('2年 1个月后')
  })

  it('小的那一个单位是 0 就不写', () => {
    expect(formatRelativeTime(5 * DAY, 'en-US')).toBe('5 days ago')
    expect(formatRelativeTime(5 * DAY + 30 * MINUTE, 'en-US')).toBe('5 days ago')
    expect(formatRelativeTime(4 * HOUR, ZH)).toBe('4小时前')
    expect(formatRelativeTime(7 * MINUTE, ZH)).toBe('7分钟前')
  })

  it('一分钟内写 Intl 的「现在」（含刚好 0）；满一分钟换成「1 分钟前」', () => {
    expect(formatRelativeTime(0, 'en-US')).toBe('now')
    expect(formatRelativeTime(59_999, ZH)).toBe('现在')
    expect(formatRelativeTime(MINUTE, 'en-US')).toBe('1 minute ago')
    expect(formatRelativeTime(MINUTE + 1000, 'en-US')).toBe('1 minute 1 second ago')
  })

  it('未来的时刻按语言写「后 / in」，一分钟内也是「现在」', () => {
    expect(formatRelativeTime(-3 * HOUR, 'en-US')).toBe('in 3 hours')
    expect(formatRelativeTime(-3 * HOUR, ZH)).toBe('3小时后')
    expect(formatRelativeTime(-(2 * DAY + 6 * HOUR), 'en-US')).toBe('in 2 days 6 hours')
    expect(formatRelativeTime(-30 * SECOND, 'en-US')).toBe('now')
  })

  it('不给 locale 就是英文', () => {
    expect(formatRelativeTime(5 * DAY)).toBe('5 days ago')
  })
})

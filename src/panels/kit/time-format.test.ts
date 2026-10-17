// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { formatDayMinute, formatTime } from './time-format'

describe('时间的写法', () => {
  it('成交带：本地时间到秒，可带毫秒', () => {
    const time = new Date(2026, 9, 8, 9, 5, 7, 42).getTime()
    expect(formatTime(time)).toBe('09:05:07')
    expect(formatTime(time, true)).toBe('09:05:07.042')
  })

  it('统计面板指着的那一格：本地的「几月几日 时:分」', () => {
    expect(formatDayMinute(new Date(2026, 0, 5, 8, 0).getTime())).toBe('1月5日 08:00')
  })
})

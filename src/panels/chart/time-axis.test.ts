import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_TIME_FORMAT, formatBarTime } from '@katanaview/chart'
import { chartSpec } from './spec'
import { DATE_FORMATS, timeAxisFields, timeFormatOptions } from './time-axis'

describe('设置 › 时间轴的时间写法', () => {
  it('什么也没设时就是加这些设置之前的写法', () => {
    expect(timeFormatOptions({})).toEqual(DEFAULT_TIME_FORMAT)
    expect(timeFormatOptions({})).toEqual({ dateFormat: 'ymd', weekday: true, hours: '24' })
  })

  it('字段的默认值就是映射的默认值，也都在时间轴页上', () => {
    const defaults = Object.fromEntries(timeAxisFields.map((field) => [field.key, field.default]))
    expect(timeFormatOptions(defaults)).toEqual(DEFAULT_TIME_FORMAT)
    expect(chartSpec.fields.filter((field) => timeAxisFields.some((item) => item.key === field.key))).toHaveLength(
      timeAxisFields.length,
    )
    expect(timeAxisFields.map((field) => field.key)).toEqual([
      'timeWeekday',
      'dateFormat',
      'hourFormat',
      'pinLeftOnIntervalChange',
    ])
    expect(timeAxisFields.every((field) => field.tab === 'timeAxis')).toBe(true)
  })

  it('每项照设置走；星期只有明确关掉才关；认不得的值回到默认', () => {
    expect(timeFormatOptions({ dateFormat: 'dmy', timeWeekday: false, hourFormat: '12' })).toEqual({
      dateFormat: 'dmy',
      weekday: false,
      hours: '12',
    })
    expect(timeFormatOptions({ timeWeekday: 'no', dateFormat: 'iso', hourFormat: 12 })).toEqual(DEFAULT_TIME_FORMAT)
  })

  it('日期格式的下拉用同一个日子举例，五种写法各不相同', () => {
    expect(DATE_FORMATS.map(([, text]) => text)).toEqual([
      '2026-10-15',
      '15/10/2026',
      '10/15/2026',
      '2026年10月15日',
      "15 Oct '26",
    ])
  })

  it('设置的值写进图上的时间标签：同一根柱在三种设置下的写法', () => {
    const time = Date.UTC(2026, 9, 15, 14, 30)
    const at = (settings: Record<string, unknown>) =>
      formatBarTime(time, { timeZone: 'utc', intervalMs: 300_000, timeFormat: timeFormatOptions(settings) })
    expect(at({})).toBe('2026-10-15 周四 14:30')
    expect(at({ dateFormat: 'mdy', timeWeekday: false, hourFormat: '12' })).toBe('10/15/2026 2:30 PM')
    expect(at({ dateFormat: 'cn' })).toBe('2026年10月15日 周四 14:30')
  })
})

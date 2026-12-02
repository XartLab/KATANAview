// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { formatUtcOffset, isValidTimeZone, zoneOffsetMs, zonedParts, zonedWallToTime } from './zone'

const utc = (text: string) => Date.parse(`${text}Z`)
const HOUR = 3_600_000

describe('IANA 时区换算（交给 Intl，不手写偏移）', () => {
  it('固定偏移的时区：东八区、印度（+5:30）、UTC', () => {
    const time = utc('2026-10-17T10:45:30.250')
    expect(zonedParts(time, 'Asia/Shanghai')).toMatchObject({
      day: 17,
      hour: 18,
      minute: 45,
      second: 30,
      millisecond: 250,
    })
    expect(zonedParts(time, 'Asia/Kolkata')).toMatchObject({ hour: 16, minute: 15 })
    expect(zonedParts(time, 'utc')).toMatchObject({ hour: 10, minute: 45 })
  })

  it('跨日、跨月、跨年', () => {
    expect(zonedParts(utc('2026-10-31T20:00'), 'Asia/Shanghai')).toMatchObject({ month: 10, day: 1, hour: 4 })
    expect(zonedParts(utc('2026-12-31T20:00'), 'Asia/Shanghai')).toMatchObject({ year: 2027, month: 0, day: 1 })
    expect(zonedParts(utc('2026-03-01T03:00'), 'America/New_York')).toMatchObject({ month: 1, day: 28, hour: 22 })
    expect(zonedParts(utc('2026-03-01T03:00'), 'America/New_York').weekday).toBe(6)
  })

  it('夏令时开始日（纽约 2026-03-08 02:00 拨快到 03:00）：偏移从 -5 变 -4', () => {
    expect(zoneOffsetMs(utc('2026-03-08T06:59'), 'America/New_York')).toBe(-5 * HOUR)
    expect(zoneOffsetMs(utc('2026-03-08T07:00'), 'America/New_York')).toBe(-4 * HOUR)
    // 分钟线连着走：06:58Z、06:59Z 是 01:58、01:59 EST，07:00Z 直接是 03:00 EDT
    const clock = (text: string) => {
      const p = zonedParts(utc(text), 'America/New_York')
      return `${p.hour}:${String(p.minute).padStart(2, '0')}`
    }
    expect([clock('2026-03-08T06:58'), clock('2026-03-08T06:59'), clock('2026-03-08T07:00')]).toEqual([
      '1:58',
      '1:59',
      '3:00',
    ])
  })

  it('夏令时结束日（纽约 2026-11-01 02:00 拨回 01:00）：01:xx 出现两次', () => {
    const clock = (text: string) => {
      const p = zonedParts(utc(text), 'America/New_York')
      return `${p.hour}:${String(p.minute).padStart(2, '0')}`
    }
    expect([
      clock('2026-11-01T05:30'),
      clock('2026-11-01T06:00'),
      clock('2026-11-01T06:30'),
      clock('2026-11-01T07:00'),
    ]).toEqual(['1:30', '1:00', '1:30', '2:00'])
    expect(zoneOffsetMs(utc('2026-11-01T05:59'), 'America/New_York')).toBe(-4 * HOUR)
    expect(zoneOffsetMs(utc('2026-11-01T06:00'), 'America/New_York')).toBe(-5 * HOUR)
  })

  it('南半球夏令时（悉尼 2026-10-04 拨快、2026-04-05 拨回）', () => {
    expect(zoneOffsetMs(utc('2026-10-03T15:59'), 'Australia/Sydney')).toBe(10 * HOUR)
    expect(zoneOffsetMs(utc('2026-10-03T16:00'), 'Australia/Sydney')).toBe(11 * HOUR)
    expect(zoneOffsetMs(utc('2026-04-04T15:59'), 'Australia/Sydney')).toBe(11 * HOUR)
    expect(zoneOffsetMs(utc('2026-04-04T16:00'), 'Australia/Sydney')).toBe(10 * HOUR)
  })

  it('不认的名字当 UTC，不抛；isValidTimeZone 能分出来', () => {
    expect(zoneOffsetMs(utc('2026-10-17T00:00'), 'Mars/Olympus')).toBe(0)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(isValidTimeZone('Asia/Shanghai')).toBe(true)
    expect(isValidTimeZone('local')).toBe(true)
    expect(isValidTimeZone('utc')).toBe(true)
  })
})

describe('本地时区跟着浏览器（进程的 TZ）', () => {
  // 还原 TZ 不能用 delete：Node 只在给 TZ 赋值时重置时区，delete 之后进程仍停在上一个时区（2026-11-13 本机 Node v26.12.1 实测），
  // 共用 worker 里后跑的文件会按纽约时间算（#1829）。没设 TZ 时还原成开跑前的系统时区名。
  const saved = process.env.TZ ?? new Intl.DateTimeFormat().resolvedOptions().timeZone
  afterEach(() => {
    process.env.TZ = saved
  })

  it('local 与 utc 互换：同一刻，两边的墙上时间差一个偏移', () => {
    process.env.TZ = 'Asia/Shanghai'
    const time = utc('2026-10-17T18:00')
    expect(zonedParts(time, 'local').hour).toBe(2)
    expect(zonedParts(time, 'local').day).toBe(18)
    expect(zonedParts(time, 'utc').hour).toBe(18)
    expect(zonedWallToTime({ year: 2026, month: 9, day: 18, hour: 2 }, 'local')).toBe(time)
    process.env.TZ = 'America/New_York'
    expect(zonedParts(time, 'local').hour).toBe(14)
    expect(zonedParts(time, 'local').day).toBe(17)
  })
})

describe('墙上时间 → 时刻（输入框按显示时区解释）', () => {
  const wall = (month: number, day: number, hour: number, minute = 0) => ({ year: 2026, month, day, hour, minute })

  it('普通的一天：东八区 18:00 是 10:00Z', () => {
    expect(zonedWallToTime(wall(9, 17, 18), 'Asia/Shanghai')).toBe(utc('2026-10-17T10:00'))
    expect(zonedWallToTime(wall(9, 17, 18), 'utc')).toBe(utc('2026-10-17T18:00'))
  })

  it('与 zonedParts 互逆（切换日前后每半小时）', () => {
    for (const zone of ['America/New_York', 'Australia/Sydney', 'Europe/London']) {
      for (let time = utc('2026-03-07T00:00'); time < utc('2026-04-08T00:00'); time += 1_800_000) {
        const p = zonedParts(time, zone)
        const back = zonedWallToTime(p, zone)
        // 回拨的那一小时有两个时刻对应同一个墙上时间，取第一次：只许早不许晚，且墙上时间对得上
        expect(back).toBeLessThanOrEqual(time)
        expect(zonedParts(back, zone)).toMatchObject({ hour: p.hour, minute: p.minute, day: p.day })
      }
    }
  })

  it('春天被跳过的钟点（纽约 2026-03-08 02:30）顺延到拨快之后：03:30 EDT', () => {
    const time = zonedWallToTime(wall(2, 8, 2, 30), 'America/New_York')
    expect(time).toBe(utc('2026-03-08T07:30'))
    expect(zonedParts(time, 'America/New_York')).toMatchObject({ hour: 3, minute: 30 })
  })

  it('秋天出现两次的钟点（纽约 2026-11-01 01:30）取第一次：EDT', () => {
    expect(zonedWallToTime(wall(10, 1, 1, 30), 'America/New_York')).toBe(utc('2026-11-01T05:30'))
  })

  it('切换日里别的钟点不受影响', () => {
    expect(zonedWallToTime(wall(2, 8, 12), 'America/New_York')).toBe(utc('2026-03-08T16:00'))
    expect(zonedWallToTime(wall(2, 8, 0, 30), 'America/New_York')).toBe(utc('2026-03-08T05:30'))
    expect(zonedWallToTime(wall(10, 1, 12), 'America/New_York')).toBe(utc('2026-11-01T17:00'))
  })
})

describe('偏移的写法', () => {
  it('UTC、UTC+8、UTC+5:30、UTC-4', () => {
    expect(formatUtcOffset(0)).toBe('UTC')
    expect(formatUtcOffset(8 * HOUR)).toBe('UTC+8')
    expect(formatUtcOffset(5.5 * HOUR)).toBe('UTC+5:30')
    expect(formatUtcOffset(-4 * HOUR)).toBe('UTC-4')
  })
})

describe('假计时器下首次用到的时区（#1064）', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // 假计时器会把 Intl.DateTimeFormat 换成带假时钟的包装，其 formatToParts 把 0 当成「没传时间」、取假时钟的现在。
  // 缓存里的格式器若是在假计时器下建的，假计时器还原后仍是那个包装；共用 worker 里别的文件会读到它。
  // 用别处不用的时区，保证这里是它的第一次。
  it('纪元 0 和第一个 15 分钟桶内的时刻，偏移照样对', () => {
    vi.useFakeTimers()
    vi.setSystemTime(utc('2026-10-26T06:00'))
    expect(zoneOffsetMs(0, 'Asia/Dubai')).toBe(4 * HOUR)
    vi.useRealTimers()
    expect(zoneOffsetMs(0, 'Asia/Dubai')).toBe(4 * HOUR)
    expect(zoneOffsetMs(1, 'Asia/Dubai')).toBe(4 * HOUR)
    expect(zonedParts(0, 'Asia/Dubai').hour).toBe(4)
  })
})

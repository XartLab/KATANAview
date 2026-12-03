// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  barTimeParts,
  formatBarTime,
  formatCrosshairTime,
  formatDate,
  formatTimeOfDay,
  TimeMarks,
  timeWeight,
} from './time-ticks'
import { DATE_FORMAT_IDS, DEFAULT_TIME_FORMAT } from './types'
import { zonedParts } from './zone'

const utc = (text: string) => Date.parse(`${text}Z`)
const ZH = 'zh-CN'
const zhLocalization = { locale: ZH }

describe('时间刻度分级（照 TradingView：年 > 月 > 日 > 整点 > 分钟）', () => {
  it('跨年、跨月、跨日、整点、分钟依次降级', () => {
    const w = (a: string, b: string) => timeWeight(utc(a), utc(b), 'utc')
    expect(w('2025-12-31T23:00', '2026-01-01T00:00')).toBeGreaterThan(w('2026-09-30T23:00', '2026-10-01T00:00'))
    expect(w('2026-09-30T23:00', '2026-10-01T00:00')).toBeGreaterThan(w('2026-10-05T23:00', '2026-10-06T00:00'))
    expect(w('2026-10-05T23:00', '2026-10-06T00:00')).toBeGreaterThan(w('2026-10-06T11:00', '2026-10-06T12:00'))
    expect(w('2026-10-06T11:00', '2026-10-06T12:00')).toBeGreaterThan(w('2026-10-06T12:05', '2026-10-06T12:10'))
  })

  // 参照：逐项比年月日时分的写法（拆成整数除法之前的实现）。分值取 timeWeight 的实际输出对照，所以只在这里列出规则：
  // 年不同 > 月不同 > 日不同 > 小时不同（0/12 点、6 的倍数、3 的倍数、其余）> 分钟不同（30、15、5 的倍数、其余）> 秒。
  const reference = (previous: number | null, time: number, zone: string) => {
    const now = zonedParts(time, zone)
    const before = zonedParts(previous ?? time - 1, zone)
    if (now.year !== before.year) return 'year'
    if (now.month !== before.month) return 'month'
    if (now.day !== before.day) return 'day'
    if (now.hour !== before.hour)
      return `hour${now.hour % 12 === 0 ? 12 : now.hour % 6 === 0 ? 6 : now.hour % 3 === 0 ? 3 : 1}`
    if (now.minute !== before.minute)
      return `minute${now.minute % 30 === 0 ? 30 : now.minute % 15 === 0 ? 15 : now.minute % 5 === 0 ? 5 : 1}`
    return 'second'
  }
  const NAMES: Record<number, string> = {
    70: 'year',
    60: 'month',
    50: 'day',
    36: 'hour12',
    34: 'hour6',
    32: 'hour3',
    30: 'hour1',
    26: 'minute30',
    24: 'minute15',
    22: 'minute5',
    20: 'minute1',
    10: 'second',
  }

  it('跟逐项比年月日时分的写法分级一致：各时区、跨年跨月跨夏令时、1 秒到 1 小时的周期', () => {
    for (const zone of ['utc', 'Asia/Shanghai', 'America/New_York', 'Pacific/Kiritimati', 'local']) {
      for (const [start, step] of [
        [utc('2025-12-31T22:00'), 1000],
        [utc('2026-03-07T00:00'), 60_000],
        [utc('2026-03-08T05:00'), 5 * 60_000],
        [utc('2026-11-01T03:00'), 60_000],
        [utc('2026-02-27T00:00'), 3_600_000],
        [utc('1969-12-31T22:00'), 60_000],
      ]) {
        const times = Array.from({ length: 3000 }, (_, i) => start + i * step)
        const marks = new TimeMarks()
        marks.sync(
          times.map((time) => ({ time })),
          zone,
        )
        for (let i = 0; i < times.length; i++) {
          const expected = reference(i > 0 ? times[i - 1] : null, times[i], zone)
          expect(NAMES[timeWeight(i > 0 ? times[i - 1] : null, times[i], zone)]).toBe(expected)
        }
        // TimeMarks 一路带着上一根的墙上时间算：整段一次算与分两段（后一段是末尾新增）算，挑出的刻度要一样。
        const chunked = new TimeMarks()
        chunked.sync(
          times.slice(0, 1700).map((time) => ({ time })),
          zone,
        )
        chunked.sync(
          times.map((time) => ({ time })),
          zone,
        )
        expect(chunked.ticks(0, times.length - 1, 7)).toEqual(marks.ticks(0, times.length - 1, 7))
        expect(marks.ticks(0, times.length - 1, 7).length).toBeGreaterThan(10)
      }
    }
  })

  const marksOf = (times: number[], locale = ZH) => {
    const marks = new TimeMarks()
    marks.sync(
      times.map((time) => ({ time })),
      'utc',
      '24',
      locale,
    )
    return marks
  }
  const hourly = [utc('2026-10-05T23:00'), utc('2026-10-06T00:00'), utc('2026-10-06T01:00')]

  it('标签：年写年，月写「10月」，日写「6日」，其余写时分', () => {
    expect(
      marksOf(hourly)
        .ticks(0, 2, 1)
        .map((tick) => tick.label),
    ).toEqual(['23:00', '6日', '01:00'])
  })

  it('挤不下时留级别高的', () => {
    expect(
      marksOf(hourly)
        .ticks(0, 2, 2)
        .map((tick) => tick.label),
    ).toEqual(['6日'])
  })

  it('locale 管月份、几号、星期的写法：zh-CN 写「10月」「6日」「周二」，en-US 写 Oct、6、Tue，不给 locale 就是 en-US', () => {
    const months = [utc('2026-09-30T00:00'), utc('2026-10-01T00:00')]
    const labelsOf = (times: number[], locale?: string) => {
      const marks = new TimeMarks()
      if (locale)
        marks.sync(
          times.map((time) => ({ time })),
          'utc',
          '24',
          locale,
        )
      else
        marks.sync(
          times.map((time) => ({ time })),
          'utc',
        )
      return marks.ticks(0, times.length - 1, 1).map((tick) => tick.label)
    }
    expect(labelsOf(months, ZH)).toEqual(['30', '10月'].map((text) => (text === '30' ? '30日' : text)))
    expect(labelsOf(months, 'en-US')).toEqual(['30', 'Oct'])
    expect(labelsOf(months)).toEqual(['30', 'Oct'])
    expect(labelsOf(hourly, ZH)).toContain('6日')
    expect(labelsOf(hourly, 'en-US')).toContain('6')
    const time = utc('2026-10-06T14:35')
    expect(formatCrosshairTime(time, 'utc', false, false, DEFAULT_TIME_FORMAT, ZH)).toBe('周二 2026-10-06 14:35')
    expect(formatCrosshairTime(time, 'utc', false, false, DEFAULT_TIME_FORMAT, 'en-US')).toBe('Tue 2026-10-06 14:35')
    expect(formatCrosshairTime(time, 'utc', false)).toBe('Tue 2026-10-06 14:35')
    expect(formatDate(1997, 8, 29, 'mon-d-yyyy', 'en-US')).toBe('Sep 29, 1997')
    expect(formatDate(1997, 8, 29, 'mon-d-yyyy', ZH)).toBe('9月 29, 1997')
  })

  const minutes = (count: number) =>
    Array.from({ length: count }, (_, index) => utc('2026-10-06T00:00') + (index - 7) * 60_000)

  it('平移时刻度不变：可见窗口挪动，两个窗口重叠部分的刻度一模一样', () => {
    const marks = marksOf(minutes(600))
    const key = (from: number, to: number) =>
      marks
        .ticks(from, to, 12)
        .filter((tick) => tick.index >= 200 && tick.index <= 300)
        .map((tick) => `${tick.index}:${tick.label}`)
    const first = key(150, 300)
    expect(first.length).toBeGreaterThan(3)
    for (const shift of [1, 2, 3, 5, 7, 11])
      expect(key(150 + shift, 300 + shift).filter((item) => Number(item.split(':')[0]) <= 300)).toEqual(
        first.filter((item) => Number(item.split(':')[0]) >= 200),
      )
  })

  it('末尾新增 K 线只补算新的，结果跟整段重算一样；往前补历史全部重算', () => {
    const all = minutes(300)
    const marks = new TimeMarks()
    marks.sync(
      all.slice(0, 250).map((time) => ({ time })),
      'utc',
      '24',
      ZH,
    )
    marks.ticks(0, 249, 8)
    marks.sync(
      all.map((time) => ({ time })),
      'utc',
      '24',
      ZH,
    )
    expect(marks.ticks(0, 299, 8)).toEqual(marksOf(all).ticks(0, 299, 8))
    const earlier = [utc('2026-10-05T23:00'), ...all]
    marks.sync(
      earlier.map((time) => ({ time })),
      'utc',
      '24',
      ZH,
    )
    expect(marks.ticks(0, 300, 8)).toEqual(marksOf(earlier).ticks(0, 300, 8))
  })

  it('十字线时间：日期 + 星期 + 时分', () => {
    expect(formatCrosshairTime(utc('2026-10-06T14:35'), 'utc', false, false, DEFAULT_TIME_FORMAT, ZH)).toBe(
      '周二 2026-10-06 14:35',
    )
    expect(formatCrosshairTime(utc('2026-10-06T00:00'), 'utc', true, false, DEFAULT_TIME_FORMAT, ZH)).toBe(
      '周二 2026-10-06',
    )
  })

  it('一根柱的时间跟十字线标签同一个写法：日线只写日期，分钟线到分，不到一分钟的周期与非时间柱带秒', () => {
    const time = utc('2026-10-06T14:35:42')
    const at = (intervalMs: number | null) =>
      formatBarTime(time, { timeZone: 'utc', intervalMs, localization: zhLocalization })
    expect(at(86_400_000)).toBe('周二 2026-10-06')
    expect(at(300_000)).toBe('周二 2026-10-06 14:35')
    expect(at(60_000)).toBe('周二 2026-10-06 14:35')
    expect(at(15_000)).toBe('周二 2026-10-06 14:35:42')
    // 超过一分钟但不是整分（90 秒，#2307）：柱开在半分上，也要带秒
    expect(at(90_000)).toBe('周二 2026-10-06 14:35:42')
    expect(at(null)).toBe('周二 2026-10-06 14:35:42')
  })

  it('拆成日期和时刻两截的写法，接起来就是一根柱的时间那一行；日线没有时刻', () => {
    const time = utc('2026-10-06T14:35:42')
    for (const intervalMs of [86_400_000, 300_000, 60_000, 15_000, null]) {
      const options = { timeZone: 'utc' as const, intervalMs, localization: zhLocalization }
      const { date, clock } = barTimeParts(time, options)
      expect(clock === null ? date : `${date} ${clock}`).toBe(formatBarTime(time, options))
    }
    const at = (intervalMs: number | null) =>
      barTimeParts(time, { timeZone: 'utc', intervalMs, localization: zhLocalization })
    expect(at(86_400_000)).toEqual({ date: '周二 2026-10-06', clock: null })
    expect(at(300_000)).toEqual({ date: '周二 2026-10-06', clock: '14:35' })
    expect(at(15_000)).toEqual({ date: '周二 2026-10-06', clock: '14:35:42' })
    expect(at(null)).toEqual({ date: '周二 2026-10-06', clock: '14:35:42' })
  })

  describe('IANA 时区（图表可以单独选交易所的时区）', () => {
    it('十字线与时间轴标签按那个时区写：东八区比 UTC 快 8 小时，跨日时日期跟着变', () => {
      const time = utc('2026-10-06T20:35')
      expect(formatCrosshairTime(time, 'Asia/Shanghai', false, false, DEFAULT_TIME_FORMAT, ZH)).toBe(
        '周三 2026-10-07 04:35',
      )
      expect(formatCrosshairTime(time, 'America/New_York', false, false, DEFAULT_TIME_FORMAT, ZH)).toBe(
        '周二 2026-10-06 16:35',
      )
      const marks = new TimeMarks()
      marks.sync([{ time: utc('2026-10-06T15:00') }, { time: utc('2026-10-06T16:00') }], 'Asia/Shanghai', '24', ZH)
      expect(marks.ticks(0, 1, 1).map((tick) => tick.label)).toEqual(['23:00', '7日'])
    })

    it('夏令时切换日的分钟线：纽约 2026-03-08 06:59Z 是 01:59，07:00Z 直接是 03:00', () => {
      const at = (text: string) =>
        formatCrosshairTime(utc(text), 'America/New_York', false, false, DEFAULT_TIME_FORMAT, ZH)
      expect(at('2026-03-08T06:59')).toBe('周日 2026-03-08 01:59')
      expect(at('2026-03-08T07:00')).toBe('周日 2026-03-08 03:00')
      expect(at('2026-11-01T05:59')).toBe('周日 2026-11-01 01:59')
      expect(at('2026-11-01T06:00')).toBe('周日 2026-11-01 01:00')
    })

    it('日线及以上柱的时间戳是交易日的 UTC 0 点，写那一天，不跟显示时区（西边的时区也不差一天）', () => {
      const time = utc('2026-10-06T00:00')
      expect(formatCrosshairTime(time, 'America/New_York', true, false, DEFAULT_TIME_FORMAT, ZH)).toBe(
        '周二 2026-10-06',
      )
      expect(
        formatBarTime(time, { timeZone: 'America/New_York', intervalMs: 86_400_000, localization: zhLocalization }),
      ).toBe('周二 2026-10-06')
      // 日内的同一刻按显示时区写：纽约是前一天晚上
      expect(
        formatBarTime(time, { timeZone: 'America/New_York', intervalMs: 3_600_000, localization: zhLocalization }),
      ).toBe('周一 2026-10-05 20:00')
    })

    it('月线、年线没有定长周期（intervalMs 是 null），用 dayBars 说明是日线以上：只写日期，不换时区，不带秒', () => {
      const time = utc('2026-10-01T00:00')
      const options = {
        timeZone: 'America/New_York',
        intervalMs: null,
        dayBars: true,
        localization: zhLocalization,
      } as const
      expect(formatBarTime(time, options)).toBe('周四 2026-10-01')
      expect(barTimeParts(time, options)).toEqual({ date: '周四 2026-10-01', clock: null })
      // 不说是日线以上，就是非时间柱：按显示时区写，带秒
      expect(formatBarTime(time, { ...options, dayBars: false })).toBe('周三 2026-09-30 20:00:00')
    })
  })

  describe('日期格式、星期、12 / 24 小时制', () => {
    const time = utc('2026-10-06T14:05:09')
    const at = (timeFormat: Parameters<typeof barTimeParts>[1]['timeFormat'], intervalMs: number | null = 300_000) =>
      formatBarTime(time, { timeZone: 'utc', intervalMs, timeFormat, localization: zhLocalization })

    it('18 种日期写法：1997-09-29（两位数的月日）逐一对照', () => {
      const written = Object.fromEntries(DATE_FORMAT_IDS.map((id) => [id, formatDate(1997, 8, 29, id, ZH)]))
      expect(written).toEqual({
        'q-yy': "Q3 '97",
        'q-yyyy': 'Q3 1997',
        'd-mon-yy': "29 9月 '97",
        'mon-yy': "9月 '97",
        'mon-d-yyyy': '9月 29, 1997',
        'mon-yyyy': '9月 1997',
        'mon-d': '9月 29',
        'd-mon': '29 9月',
        'yyyy-mm-dd': '1997-09-29',
        'yy-mm-dd': '97-09-29',
        'yy/mm/dd': '97/09/29',
        'yyyy/mm/dd': '1997/09/29',
        'dd-mm-yyyy': '29-09-1997',
        'dd-mm-yy': '29-09-97',
        'dd/mm/yy': '29/09/97',
        'dd/mm/yyyy': '29/09/1997',
        'mm/dd/yy': '09/29/97',
        'mm/dd/yyyy': '09/29/1997',
      })
    })

    it('个位数的月、日、两位年：数字格式补零，带月份名的格式月日不补零，两位年补零', () => {
      const day = (id: Parameters<typeof formatDate>[3]) => formatDate(2005, 0, 6, id, ZH)
      expect(day('yyyy-mm-dd')).toBe('2005-01-06')
      expect(day('dd/mm/yy')).toBe('06/01/05')
      expect(day('mm/dd/yyyy')).toBe('01/06/2005')
      expect(day('d-mon-yy')).toBe("6 1月 '05")
      expect(day('mon-d-yyyy')).toBe('1月 6, 2005')
      expect(day('mon-d')).toBe('1月 6')
      expect(day('mon-yy')).toBe("1月 '05")
    })

    it('季度按月份分：1-3 月 Q1、4-6 月 Q2、7-9 月 Q3、10-12 月 Q4', () => {
      const quarters = [0, 2, 3, 5, 6, 8, 9, 11].map((month) => formatDate(2026, month, 15, 'q-yyyy'))
      expect(quarters).toEqual(['Q1 2026', 'Q1 2026', 'Q2 2026', 'Q2 2026', 'Q3 2026', 'Q3 2026', 'Q4 2026', 'Q4 2026'])
    })

    it('名单：18 种，顺序照 TradingView，没有重复，默认的年-月-日在里面', () => {
      expect(new Set(DATE_FORMAT_IDS).size).toBe(DATE_FORMAT_IDS.length)
      expect(DATE_FORMAT_IDS).toHaveLength(18)
      expect(DATE_FORMAT_IDS).toContain(DEFAULT_TIME_FORMAT.dateFormat)
    })

    it('认不得的格式回到年-月-日', () => {
      expect(formatDate(2026, 9, 6, 'iso' as never)).toBe('2026-10-06')
    })

    it('星期开关只管星期：关了日期前面不带周几，时刻不变', () => {
      expect(at({ dateFormat: 'yyyy-mm-dd', weekday: true, hours: '24' })).toBe('周二 2026-10-06 14:05')
      expect(at({ dateFormat: 'yyyy-mm-dd', weekday: false, hours: '24' })).toBe('2026-10-06 14:05')
      expect(at({ dateFormat: 'd-mon-yy', weekday: true, hours: '24' })).toBe("周二 6 10月 '26 14:05")
      expect(at({ dateFormat: 'q-yy', weekday: true, hours: '24' })).toBe("周二 Q4 '26 14:05")
      expect(at({ dateFormat: 'q-yy', weekday: false, hours: '24' })).toBe("Q4 '26 14:05")
    })

    it('12 小时制：下午加 PM、小时不补零；0 点写 12 AM，中午写 12 PM；带秒时秒在 AM / PM 前面', () => {
      expect(formatTimeOfDay(14, 5, null, '12')).toBe('2:05 PM')
      expect(formatTimeOfDay(0, 0, null, '12')).toBe('12:00 AM')
      expect(formatTimeOfDay(12, 30, null, '12')).toBe('12:30 PM')
      expect(formatTimeOfDay(9, 7, 3, '12')).toBe('9:07:03 AM')
      expect(formatTimeOfDay(0, 7, 3, '24')).toBe('00:07:03')
      expect(at({ dateFormat: 'mm/dd/yyyy', weekday: false, hours: '12' })).toBe('10/06/2026 2:05 PM')
      expect(at({ dateFormat: 'mm/dd/yyyy', weekday: false, hours: '12' }, null)).toBe('10/06/2026 2:05:09 PM')
      expect(at({ dateFormat: 'dd-mm-yy', weekday: true, hours: '12' })).toBe('周二 06-10-26 2:05 PM')
    })

    it('日线只有日期，也按选的日期格式写', () => {
      expect(at({ dateFormat: 'mon-d-yyyy', weekday: true, hours: '12' }, 86_400_000)).toBe('周二 10月 6, 2026')
    })

    it('季度、只有月份的格式不写几号：日内图的十字线照写日期那一截，时刻（含秒）一个不少', () => {
      expect(at({ dateFormat: 'q-yyyy', weekday: false, hours: '24' })).toBe('Q4 2026 14:05')
      expect(at({ dateFormat: 'mon-yyyy', weekday: false, hours: '12' }, null)).toBe('10月 2026 2:05:09 PM')
      expect(at({ dateFormat: 'mon-yy', weekday: true, hours: '24' }, 86_400_000)).toBe("周二 10月 '26")
    })

    it('不给格式就是默认的写法（周二 2026-10-06 14:05）', () => {
      expect(formatBarTime(time, { timeZone: 'utc', intervalMs: 300_000, localization: zhLocalization })).toBe(
        '周二 2026-10-06 14:05',
      )
    })

    it('时间轴刻度的时刻跟着小时制，日、月、年的刻度不受影响；改小时制不改挑哪几根', () => {
      const hourly = [
        utc('2026-10-05T22:00'),
        utc('2026-10-05T23:00'),
        utc('2026-10-06T00:00'),
        utc('2026-10-06T13:00'),
      ]
      const marks = new TimeMarks()
      const sync = (hours: '24' | '12') => {
        marks.sync(
          hourly.map((value) => ({ time: value })),
          'utc',
          hours,
          ZH,
        )
        return marks.ticks(0, 3, 1)
      }
      const labels24 = sync('24').map((tick) => tick.label)
      const twelve = sync('12')
      expect(labels24).toEqual(['22:00', '23:00', '6日', '13:00'])
      expect(twelve.map((tick) => tick.label)).toEqual(['10:00 PM', '11:00 PM', '6日', '1:00 PM'])
      expect(twelve.map((tick) => tick.index)).toEqual([0, 1, 2, 3])
    })
  })
})

describe('时间刻度只算可见范围附近（#1407），结果跟对整段数据算的一样', () => {
  /** 对照：#1407 之前的做法，对整段数据按级别从高到低、同级从左到右，离已挑的不到 distance 根就跳过。 */
  function wholeRun(times: number[], distance: number, zone: 'utc' = 'utc') {
    const weights = times.map((time, index) => timeWeight(index > 0 ? times[index - 1] : null, time, zone))
    const taken = new Uint8Array(times.length)
    const free = (index: number) => {
      for (let k = Math.max(0, index - distance + 1); k < Math.min(times.length, index + distance); k++)
        if (taken[k]) return false
      return true
    }
    for (const level of [...new Set(weights)].sort((a, b) => b - a))
      for (let index = 0; index < times.length; index++) if (weights[index] === level && free(index)) taken[index] = 1
    return taken
  }

  /** 固定种子的随机数（mulberry32），数据可复现。 */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** 间隔固定、偶尔缺一段（休市）的时间序列。 */
  function series(count: number, step: number, seed: number) {
    const next = random(seed)
    const times: number[] = []
    let time = utc('2026-01-01T00:00')
    for (let index = 0; index < count; index++) {
      times.push(time)
      time += step * (next() < 0.02 ? 1 + Math.floor(next() * 300) : 1)
    }
    return times
  }

  const cases = [
    { name: '1 秒', step: 1_000 },
    { name: '1 分钟', step: 60_000 },
    { name: '15 分钟', step: 900_000 },
    { name: '1 日', step: 86_400_000 },
  ]
  for (const { name, step } of cases) {
    it(`${name}的柱：各种间距、各个窗口，冷算的每个可见窗口，刻度等于整段算出来的那一部分`, () => {
      const times = series(6000, step, step)
      const fresh = () => {
        const marks = new TimeMarks()
        marks.sync(
          times.map((time) => ({ time })),
          'utc',
        )
        return marks
      }
      for (const distance of [1, 2, 3, 7, 40, 200, 1500]) {
        const whole = wholeRun(times, distance)
        // 每个窗口用一个新的 TimeMarks（冷算，不借上一次缓存的一段），窗口的头尾落在柱列的各种位置。
        for (const [from, width] of [
          [0, 100],
          [37, 100],
          [150, 400],
          [1003, 3000],
          [2901, 100],
          [3333, 77],
          [5900, 500],
          [-40, 100],
        ]) {
          const got = fresh()
            .ticks(from, from + width, distance)
            .map((tick) => tick.index)
          const want: number[] = []
          for (let index = Math.max(0, from); index <= Math.min(times.length - 1, from + width); index++)
            if (whole[index]) want.push(index)
          expect(got, `${name} 间距 ${distance} 窗口 ${from}+${width}`).toEqual(want)
        }
      }
    })
  }

  it('一格格平移时可见窗口里的刻度不会因为重算而换（不闪）', () => {
    const times = series(4000, 60_000, 3)
    const marks = new TimeMarks()
    marks.sync(
      times.map((time) => ({ time })),
      'utc',
    )
    const whole = wholeRun(times, 9)
    for (let from = 0; from < 3500; from += 13) {
      const got = marks.ticks(from, from + 200, 9).map((tick) => tick.index)
      const want: number[] = []
      for (let index = from; index <= from + 200; index++) if (whole[index]) want.push(index)
      expect(got).toEqual(want)
    }
  })

  it('末尾新增一根后，挑选照新的数据重来（不沿用旧的一段）', () => {
    const times = series(3000, 60_000, 5)
    const marks = new TimeMarks()
    marks.sync(
      times.map((time) => ({ time })),
      'utc',
    )
    marks.ticks(2800, 3000, 20)
    const grown = [...times, times[times.length - 1] + 60_000]
    marks.sync(
      grown.map((time) => ({ time })),
      'utc',
    )
    const whole = wholeRun(grown, 20)
    const got = marks.ticks(2800, 3001, 20).map((tick) => tick.index)
    expect(got).toEqual(Array.from({ length: 202 }, (_, k) => 2800 + k).filter((index) => whole[index]))
  })
})

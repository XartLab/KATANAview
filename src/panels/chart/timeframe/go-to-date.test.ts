// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import {
  RANGE_PRESETS,
  barEnds,
  centeredOn,
  dayBounds,
  FOCUS_MIN_BARS,
  firstFrom,
  fitFocus,
  focusWindow,
  intervalName,
  isDaily,
  landingNote,
  lastUpTo,
  locate,
  parseDateTime,
  rangeStart,
  toInputs,
} from './go-to-date'
import { parseFrame } from '@katanaview/market/frames'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const utc = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0) =>
  Date.UTC(year, month - 1, day, hour, minute, second)
// 本地时区的预期值一律用 Date 的本地构造算，单测在哪个时区跑都成立。
const local = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0) =>
  new Date(year, month - 1, day, hour, minute, second).getTime()
const preset = (id: string) => RANGE_PRESETS.find((item) => item.id === id)!

describe('区间快捷键：区间 → 周期', () => {
  it('九个键按 TradingView 的顺序，每个周期都是图表认的周期', () => {
    expect(RANGE_PRESETS.map((item) => item.id)).toEqual(['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'All'])
    for (const item of RANGE_PRESETS) expect(parseFrame(item.timeframe)).not.toBeNull()
  })

  it('周期表照 TradingView 按钮悬停提示：1 天 1 分钟、5 天 5 分钟、1 个月 30 分钟、3 个月 1 小时、6 个月 2 小时、今年以来日线、1 年日线、5 年周线、全部月线', () => {
    expect(Object.fromEntries(RANGE_PRESETS.map((item) => [item.id, item.timeframe]))).toEqual({
      '1D': 'M1',
      '5D': 'M5',
      '1M': 'M30',
      '3M': 'H1',
      '6M': 'H2',
      YTD: 'D',
      '1Y': 'D',
      '5Y': 'W',
      All: 'MN',
    })
  })

  it('按钮提示里的周期名：日线、周线、月线，其余是「N 分钟线」「N 小时线」', () => {
    expect(Object.fromEntries(RANGE_PRESETS.map((item) => [item.id, intervalName(item.timeframe)]))).toEqual({
      '1D': '1 分钟线',
      '5D': '5 分钟线',
      '1M': '30 分钟线',
      '3M': '1 小时线',
      '6M': '2 小时线',
      YTD: '日线',
      '1Y': '日线',
      '5Y': '周线',
      All: '月线',
    })
  })
})

describe('区间起点（rangeStart）', () => {
  const last = utc(2026, 10, 8, 3, 0)

  it('1D、5D 往回数整天，1M 到 5Y 数日历月，都从最新一根起算', () => {
    expect(rangeStart(preset('1D'), last, 'utc')).toBe(utc(2026, 10, 7, 3, 0))
    expect(rangeStart(preset('5D'), last, 'utc')).toBe(utc(2026, 10, 3, 3, 0))
    expect(rangeStart(preset('1M'), last, 'utc')).toBe(utc(2026, 9, 8, 3, 0))
    expect(rangeStart(preset('3M'), last, 'utc')).toBe(utc(2026, 7, 8, 3, 0))
    expect(rangeStart(preset('6M'), last, 'utc')).toBe(utc(2026, 4, 8, 3, 0))
    expect(rangeStart(preset('1Y'), last, 'utc')).toBe(utc(2025, 10, 8, 3, 0))
    expect(rangeStart(preset('5Y'), last, 'utc')).toBe(utc(2021, 10, 8, 3, 0))
  })

  it('往回数跨月、跨年：1D 在 3 月 1 日退到 2 月最后一天，1M 在 1 月退到去年 12 月', () => {
    expect(rangeStart(preset('1D'), utc(2026, 3, 1, 9, 30), 'utc')).toBe(utc(2026, 2, 28, 9, 30))
    expect(rangeStart(preset('1D'), utc(2024, 3, 1, 9, 30), 'utc')).toBe(utc(2024, 2, 29, 9, 30))
    expect(rangeStart(preset('1M'), utc(2026, 1, 15), 'utc')).toBe(utc(2025, 12, 15))
    expect(rangeStart(preset('5D'), utc(2026, 1, 3), 'utc')).toBe(utc(2025, 12, 29))
  })

  it('月末对不上的取那个月最后一天：3 月 31 日往回 1 个月是 2 月 28 日；闰年 2 月 29 日往回 1 年是 2 月 28 日', () => {
    expect(rangeStart(preset('1M'), utc(2026, 3, 31), 'utc')).toBe(utc(2026, 2, 28))
    expect(rangeStart(preset('1M'), utc(2024, 3, 31), 'utc')).toBe(utc(2024, 2, 29))
    expect(rangeStart(preset('6M'), utc(2026, 8, 31), 'utc')).toBe(utc(2026, 2, 28))
    expect(rangeStart(preset('1Y'), utc(2024, 2, 29), 'utc')).toBe(utc(2023, 2, 28))
  })

  it('YTD 是最新一根所在年份的 1 月 1 日 0 点；元旦当天就是那天 0 点', () => {
    expect(rangeStart(preset('YTD'), last, 'utc')).toBe(utc(2026, 1, 1))
    expect(rangeStart(preset('YTD'), utc(2027, 1, 1, 0, 0), 'utc')).toBe(utc(2027, 1, 1))
    expect(rangeStart(preset('YTD'), utc(2026, 12, 31, 23, 59), 'utc')).toBe(utc(2026, 1, 1))
  })

  it('All 没有起点（null：补到数据源没有为止）', () => {
    expect(rangeStart(preset('All'), last, 'utc')).toBeNull()
  })

  it('按图表的时区算日历：本地时区的 YTD 是本地的 1 月 1 日 0 点，1M 是本地日历的一个月', () => {
    const at = local(2026, 10, 8, 3, 0)
    expect(rangeStart(preset('YTD'), at, 'local')).toBe(local(2026, 1, 1))
    expect(rangeStart(preset('1M'), at, 'local')).toBe(local(2026, 9, 8, 3, 0))
    expect(rangeStart(preset('5D'), at, 'local')).toBe(local(2026, 10, 3, 3, 0))
    expect(rangeStart(preset('1M'), local(2026, 3, 31, 12, 0), 'local')).toBe(local(2026, 2, 28, 12, 0))
  })
})

describe('日期与时刻（parseDateTime、dayBounds、toInputs）', () => {
  it('UTC：日期 + 时刻 → 时刻；时刻空是当天 0 点；也认 HH:mm:ss', () => {
    expect(parseDateTime('2026-10-08', '14:30', 'utc')).toBe(utc(2026, 10, 8, 14, 30))
    expect(parseDateTime('2026-10-08', '', 'utc')).toBe(utc(2026, 10, 8))
    expect(parseDateTime('2026-10-08', '14:30:15', 'utc')).toBe(utc(2026, 10, 8, 14, 30, 15))
  })

  it('本地：按浏览器的本地时间解读', () => {
    expect(parseDateTime('2026-10-08', '14:30', 'local')).toBe(local(2026, 10, 8, 14, 30))
    expect(parseDateTime('2026-10-08', '', 'local')).toBe(local(2026, 10, 8))
  })

  it('不是真有的日子或钟点返回 null：2 月 30 日、13 月、25 点、60 分、格式不对、空日期', () => {
    for (const [date, time] of [
      ['2026-02-30', ''],
      ['2026-13-01', ''],
      ['2026-00-10', ''],
      ['2026-10-00', ''],
      ['2026-10-32', ''],
      ['2025-02-29', ''],
      ['2026-10-08', '25:00'],
      ['2026-10-08', '24:00'],
      ['2026-10-08', '12:60'],
      ['2026-10-08', '12:30:60'],
      ['2026-10-08', '9:30'],
      ['2026-10-08', 'noon'],
      ['2026/10/08', ''],
      ['', ''],
      ['', '12:00'],
    ])
      expect(parseDateTime(date, time, 'utc'), `${date} ${time}`).toBeNull()
  })

  it('闰年 2 月 29 日是真有的日子', () => {
    expect(parseDateTime('2024-02-29', '', 'utc')).toBe(utc(2024, 2, 29))
  })

  it('一天的起点与最后一毫秒（自定义区间的「止」是当天结束）；跨月的最后一天进到下个月 0 点之前', () => {
    expect(dayBounds('2026-10-08', 'utc')).toEqual({ start: utc(2026, 10, 8), end: utc(2026, 10, 9) - 1 })
    expect(dayBounds('2026-12-31', 'utc')).toEqual({ start: utc(2026, 12, 31), end: utc(2027, 1, 1) - 1 })
    expect(dayBounds('2026-02-28', 'utc')).toEqual({ start: utc(2026, 2, 28), end: utc(2026, 3, 1) - 1 })
    expect(dayBounds('2026-10-08', 'local')).toEqual({ start: local(2026, 10, 8), end: local(2026, 10, 9) - 1 })
    expect(dayBounds('2026-02-30', 'utc')).toBeNull()
    expect(dayBounds('', 'utc')).toBeNull()
  })

  it('时刻 → 输入框的日期与时刻，两个时区各按各的；和 parseDateTime 互逆', () => {
    expect(toInputs(utc(2026, 10, 8, 3, 5), 'utc')).toEqual({ date: '2026-10-08', time: '03:05' })
    expect(toInputs(local(2026, 1, 2, 23, 59), 'local')).toEqual({ date: '2026-01-02', time: '23:59' })
    for (const zone of ['utc', 'local'] as const) {
      const at = parseDateTime('2026-03-09', '07:45', zone)!
      const { date, time } = toInputs(at, zone)
      expect(parseDateTime(date, time, zone)).toBe(at)
    }
  })

  it('IANA 时区：上海没有夏令时，纽约冬夏差一小时；夏令时当天的钟点按规则走（2026-03-08 拨快、2026-11-01 拨回）', () => {
    expect(parseDateTime('2026-10-08', '09:30', 'Asia/Shanghai')).toBe(utc(2026, 10, 8, 1, 30))
    expect(parseDateTime('2026-01-15', '09:30', 'America/New_York')).toBe(utc(2026, 1, 15, 14, 30))
    expect(parseDateTime('2026-07-15', '09:30', 'America/New_York')).toBe(utc(2026, 7, 15, 13, 30))
    // 春天拨快：02:30 不存在，顺延到拨快之后（03:30 EDT = 07:30 UTC）
    expect(parseDateTime('2026-03-08', '02:30', 'America/New_York')).toBe(utc(2026, 3, 8, 7, 30))
    // 秋天拨回：01:30 出现两次，取第一次（EDT = 05:30 UTC）
    expect(parseDateTime('2026-11-01', '01:30', 'America/New_York')).toBe(utc(2026, 11, 1, 5, 30))
  })

  it('夏令时当天的一天不是 24 小时：纽约 2026-03-08 是 23 小时，2026-11-01 是 25 小时', () => {
    const spring = dayBounds('2026-03-08', 'America/New_York')!
    const fall = dayBounds('2026-11-01', 'America/New_York')!
    expect((spring.end + 1 - spring.start) / 3_600_000).toBe(23)
    expect((fall.end + 1 - fall.start) / 3_600_000).toBe(25)
  })

  it('输入框与时刻在 IANA 时区里互逆；跨日：UTC 凌晨在纽约是前一天', () => {
    expect(toInputs(utc(2026, 11, 1, 3, 15), 'America/New_York')).toEqual({ date: '2026-10-31', time: '23:15' })
    expect(toInputs(utc(2026, 10, 8, 20, 0), 'Asia/Shanghai')).toEqual({ date: '2026-10-09', time: '04:00' })
    const at = parseDateTime('2026-12-31', '23:59', 'Asia/Shanghai')!
    expect(toInputs(at, 'Asia/Shanghai')).toEqual({ date: '2026-12-31', time: '23:59' })
    expect(toInputs(at, 'utc')).toEqual({ date: '2026-12-31', time: '15:59' })
  })
})

describe('周期与柱的终点', () => {
  it('日线及以上只写日期：D、W、月、季、年；分钟、小时、没有周期（非时间柱）不是', () => {
    for (const frame of ['D', 'D3', 'W', 'MN', 'MN3', 'Y']) expect(isDaily(frame), frame).toBe(true)
    for (const frame of ['S1', 'M1', 'H12', null]) expect(isDaily(frame), String(frame)).toBe(false)
  })

  it('定长周期：开盘时间加周期；月、季、年按 UTC 日历桶；非时间柱到下一根开盘，最后一根没有终点', () => {
    expect(barEnds([utc(2026, 10, 8, 3, 0)], 'M5')(0)).toBe(utc(2026, 10, 8, 3, 5))
    expect(barEnds([utc(2026, 10, 8)], 'D')(0)).toBe(utc(2026, 10, 9))
    expect(barEnds([utc(2026, 2, 1)], 'MN')(0)).toBe(utc(2026, 3, 1))
    expect(barEnds([utc(2026, 12, 1)], 'MN')(0)).toBe(utc(2027, 1, 1))
    expect(barEnds([utc(2026, 1, 1)], 'MN3')(0)).toBe(utc(2026, 4, 1))
    expect(barEnds([utc(2026, 1, 1)], 'Y')(0)).toBe(utc(2027, 1, 1))
    const free = barEnds([10, 20, 20, 35], null)
    expect([free(0), free(1), free(2), free(3)]).toEqual([20, 20, 35, Infinity])
    expect(barEnds([10, 20], 'renko-not-a-frame')(0)).toBe(20)
  })
})

describe('落到哪根柱（locate）', () => {
  const min = 60_000
  const times = [0, min, 2 * min, 10 * min, 11 * min]
  const endOf = barEnds(times, 'M1')

  it('落在某根的时间里是那根（含开盘那一刻，不含终点那一刻）', () => {
    expect(locate(times, 0, endOf)).toEqual({ index: 0, kind: 'inside' })
    expect(locate(times, min + 59_999, endOf)).toEqual({ index: 1, kind: 'inside' })
    expect(locate(times, 2 * min, endOf)).toEqual({ index: 2, kind: 'inside' })
    expect(locate(times, 11 * min + 30_000, endOf)).toEqual({ index: 4, kind: 'inside' })
  })

  it('落在空隙里取离得近的一根；一样近取前一根', () => {
    // 第 2 根 3 分整结束、第 3 根 10 分整开盘：空隙是 3 分到 10 分，正中是 6 分 30 秒。
    expect(locate(times, 4 * min, endOf)).toEqual({ index: 2, kind: 'gap' })
    expect(locate(times, 9 * min, endOf)).toEqual({ index: 3, kind: 'gap' })
    expect(locate(times, 6 * min + 30_000, endOf)).toEqual({ index: 2, kind: 'gap' })
    expect(locate(times, 6 * min + 30_001, endOf)).toEqual({ index: 3, kind: 'gap' })
  })

  it('早于第一根落第一根（before），晚于最后一根落最后一根（after）', () => {
    expect(locate(times, -1, endOf)).toEqual({ index: 0, kind: 'before' })
    expect(locate(times, 12 * min, endOf)).toEqual({ index: 4, kind: 'after' })
    expect(locate(times, 100 * min, endOf)).toEqual({ index: 4, kind: 'after' })
  })

  it('没有柱返回 null', () => {
    expect(locate([], 5, () => 0)).toBeNull()
  })

  it('非时间柱（一根接着一根）：落在两根开盘之间是前一根，最后一根之后也是最后一根且仍在形成（inside）', () => {
    const ticks = [100, 200, 200, 300]
    const free = barEnds(ticks, null)
    expect(locate(ticks, 150, free)).toEqual({ index: 0, kind: 'inside' })
    expect(locate(ticks, 200, free)).toEqual({ index: 2, kind: 'inside' })
    expect(locate(ticks, 99, free)).toEqual({ index: 0, kind: 'before' })
    expect(locate(ticks, 5_000, free)).toEqual({ index: 3, kind: 'inside' })
  })

  it('日线：同一天内任意时刻落在那天的柱上', () => {
    const days = [utc(2026, 10, 5), utc(2026, 10, 6), utc(2026, 10, 7)]
    const daily = barEnds(days, 'D')
    expect(locate(days, utc(2026, 10, 6, 23, 59), daily)).toEqual({ index: 1, kind: 'inside' })
    expect(locate(days, utc(2026, 10, 8), daily)).toEqual({ index: 2, kind: 'after' })
  })

  it('周末休市的日线：周六落在周五那根和下周一那根之间，周六取近的周五，周日取近的周一', () => {
    const week = [utc(2026, 10, 9), utc(2026, 10, 12)]
    const daily = barEnds(week, 'D')
    expect(locate(week, utc(2026, 10, 10, 6), daily)).toEqual({ index: 0, kind: 'gap' })
    expect(locate(week, utc(2026, 10, 11, 18), daily)).toEqual({ index: 1, kind: 'gap' })
  })
})

describe('区间的两端（firstFrom、lastUpTo）', () => {
  const times = [10, 20, 20, 30]

  it('firstFrom：第一根开盘时间不早于 from 的序号；都比 from 早是柱数', () => {
    expect(firstFrom(times, 5)).toBe(0)
    expect(firstFrom(times, 10)).toBe(0)
    expect(firstFrom(times, 11)).toBe(1)
    expect(firstFrom(times, 20)).toBe(1)
    expect(firstFrom(times, 21)).toBe(3)
    expect(firstFrom(times, 31)).toBe(4)
    expect(firstFrom([], 1)).toBe(0)
  })

  it('lastUpTo：最后一根开盘时间不晚于 to 的序号；都比 to 晚是 -1', () => {
    expect(lastUpTo(times, 9)).toBe(-1)
    expect(lastUpTo(times, 10)).toBe(0)
    expect(lastUpTo(times, 19)).toBe(0)
    expect(lastUpTo(times, 20)).toBe(2)
    expect(lastUpTo(times, 29)).toBe(2)
    expect(lastUpTo(times, 1_000)).toBe(3)
    expect(lastUpTo([], 1)).toBe(-1)
  })
})

describe('把一根放在视野正中（centeredOn）', () => {
  it('保持现在看得见的根数，那一根在正中', () => {
    expect(centeredOn(100, { from: 80, to: 120 })).toEqual({ from: 80, to: 120 })
    expect(centeredOn(500, { from: 80, to: 120 })).toEqual({ from: 480, to: 520 })
    expect(centeredOn(3, { from: -10.5, to: 29.5 })).toEqual({ from: -17, to: 23 })
  })
})

describe('落点的说明（landingNote）', () => {
  const at = utc(2026, 10, 10, 6, 0)
  const bar = utc(2026, 10, 9, 15, 0)

  it('正好落在一根里不说话', () => {
    expect(landingNote({ index: 3, kind: 'inside' }, at, bar, 'utc', 'H1')).toBeNull()
  })

  it('其余三种说清目标时刻、为什么、落到了哪一根；时刻同十字线的写法，日线只写日期', () => {
    expect(landingNote({ index: 0, kind: 'before' }, at, bar, 'utc', 'H1')).toBe(
      '周六 2026-10-10 06:00 早于第一根柱，已落到最早的一根（周五 2026-10-09 15:00）',
    )
    expect(landingNote({ index: 9, kind: 'after' }, at, bar, 'utc', 'H1')).toBe(
      '周六 2026-10-10 06:00 还没有柱，已落到最新的一根（周五 2026-10-09 15:00）',
    )
    expect(landingNote({ index: 2, kind: 'gap' }, at, bar, 'utc', 'H1')).toBe(
      '周六 2026-10-10 06:00 没有柱（休市或数据缺口），已落到最近的一根（周五 2026-10-09 15:00）',
    )
    expect(landingNote({ index: 2, kind: 'gap' }, at, utc(2026, 10, 9), 'utc', 'D')).toBe(
      '周六 2026-10-10 没有柱（休市或数据缺口），已落到最近的一根（周五 2026-10-09）',
    )
  })
})

describe('看一段（focusWindow，面板动作 showRange）', () => {
  const MIN = 60_000
  it('最窄柱距下先让出留白，持仓超过整屏时仍能看到进场', () => {
    const visible = { from: 120, to: 220 }
    const both = fitFocus(100, 180, visible)
    expect(both.from).toBeLessThan(100)
    expect(both.to).toBeGreaterThan(180)
    const long = fitFocus(100, 240, visible)
    expect(long.from).toBeLessThan(100)
    expect(long.to).toBeGreaterThan(100)
  })
  it('开仓前到平仓后各留一半的跨度，包含整段', () => {
    // 跨度 100 分钟的一笔，一分钟一根的图：留 50 分钟（比 20 根多）
    expect(focusWindow(1000 * MIN, 1100 * MIN, MIN)).toEqual({ from: 950 * MIN, to: 1150 * MIN })
  })
  it('一笔很短也至少留 FOCUS_MIN_BARS 根柱，不缩成一两根', () => {
    const window = focusWindow(1000 * MIN, 1001 * MIN, 5 * MIN)
    expect(window.from).toBe(1000 * MIN - FOCUS_MIN_BARS * 5 * MIN)
    expect(window.to).toBe(1001 * MIN + FOCUS_MIN_BARS * 5 * MIN)
  })
  it('非时间柱没有定长（intervalMs 是 null）：只按跨度留', () => {
    expect(focusWindow(0, 100, null)).toEqual({ from: -50, to: 150 })
    expect(focusWindow(0, 0, null)).toEqual({ from: 0, to: 0 })
  })
})

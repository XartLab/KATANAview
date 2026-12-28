// SPDX-License-Identifier: AGPL-3.0-only
import { loadSimDirectory } from '@katanaview/market/sim'
import { rulesFor } from '@katanaview/market/rules'
import { describe, expect, it } from 'vite-plus/test'
import {
  auctionSpans,
  breakIndices,
  dayMinutes,
  daySummaries,
  intradayDaysOf,
  loadStart,
  missingDayReason,
  tradedOn,
  pickDays,
  shortDay,
  stepDate,
  tradeDateOf,
  tradingDays,
  windowRange,
} from './intraday-days'

// 分时多日拼接的纯逻辑（K16）。柱按 A 股的样子造：上海 9:30–11:30、13:00–15:00（UTC 1:30–3:30、5:00–7:00），收盘集合竞价 14:57 起三分钟。
const SH = 'Asia/Shanghai'
const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const bar = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 })
/** 一天的 1 分钟柱：上午 9:30 起 count 根（最多 120），下午 13:00 起其余。 */
function day(date: string, count: number, close: (minute: number) => number) {
  return Array.from({ length: count }, (_, minute) => {
    const clock = minute < 120 ? 9 * 60 + 30 + minute : 13 * 60 + (minute - 120)
    const time = at(date, `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`)
    return bar(time, close(minute))
  })
}
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'].map((name) => `周${name}`)

// 2026-12-01（周二）到 12-04（周五）四天，12-04 只走到上午 10:00（31 根）。
const BARS = [
  ...day('2026-12-01', 240, () => 10),
  ...day('2026-12-02', 240, (minute) => (minute === 239 ? 11 : 10.5)),
  ...day('2026-12-03', 240, (minute) => (minute === 239 ? 9.9 : 10.5)),
  ...day('2026-12-04', 31, () => 10.89),
]

describe('设置读法', () => {
  it('天数只认 1 / 3 / 5，别的按 1；交易日只认 YYYY-MM-DD，空串是最近一个交易日', () => {
    expect([intradayDaysOf('3'), intradayDaysOf('5'), intradayDaysOf('7'), intradayDaysOf(undefined)]).toEqual([
      3, 5, 1, 1,
    ])
    expect(tradeDateOf('2026-12-02')).toBe('2026-12-02')
    expect(tradeDateOf('')).toBeNull()
    expect(tradeDateOf('12-02')).toBeNull()
  })
})

describe('按交易日切段', () => {
  it('按交易所当地日期切，柱序号连续', () => {
    const days = tradingDays(BARS, SH)
    expect(days.map((item) => item.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'])
    expect(days[1]).toEqual({ date: '2026-12-02', first: 240, last: 479 })
    expect(days[3].last).toBe(BARS.length - 1)
  })

  it('没有规则的品种按 UTC 日切', () => {
    const utc = [bar(Date.parse('2026-12-01T23:59:00Z'), 1), bar(Date.parse('2026-12-02T00:00:00Z'), 1)]
    expect(tradingDays(utc, null).map((item) => item.date)).toEqual(['2026-12-01', '2026-12-02'])
  })
})

describe('挑日子', () => {
  const days = tradingDays(BARS, SH)

  it('没指定交易日：最后 n 天；不够 n 天就给有的那几天', () => {
    const three = pickDays(days, 3, null)
    expect(three.kind === 'ok' && three.days.map((item) => item.date)).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ])
    const five = pickDays(days, 5, null)
    expect(five.kind === 'ok' && five.days.length).toBe(4)
  })

  it('指定交易日：以它为最后一天往前数', () => {
    const picked = pickDays(days, 3, '2026-12-03')
    expect(picked.kind === 'ok' && picked.days.map((item) => item.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ])
  })

  it('比最早一天还早是 before；在范围里却没有柱是 missing；比最后一天晚按最后一天', () => {
    expect(pickDays(days, 1, '2026-11-20')).toEqual({ kind: 'before', target: '2026-11-20', first: '2026-12-01' })
    const gap = tradingDays([...day('2026-12-01', 2, () => 1), ...day('2026-12-03', 2, () => 1)], SH)
    expect(pickDays(gap, 1, '2026-12-02')).toEqual({ kind: 'missing', target: '2026-12-02' })
    const late = pickDays(days, 1, '2026-12-31')
    expect(late.kind === 'ok' && late.days[0].date).toBe('2026-12-04')
    expect(pickDays([], 1, null)).toEqual({ kind: 'empty' })
  })
})

describe('每天的昨收与涨跌幅', () => {
  it('昨收是前一根（前一交易日最后一根）的收盘；图上最早一天没有昨收', () => {
    const days = tradingDays(BARS, SH)
    const [first, second, third, fourth] = daySummaries(BARS, days)
    expect(first.prevClose).toBeNull()
    expect(first.change).toBeNull()
    expect(second.prevClose).toBe(10)
    expect(second.change).toBeCloseTo(0.1, 9)
    expect(third.prevClose).toBe(11)
    expect(fourth.prevClose).toBe(9.9)
    expect(fourth.change).toBeCloseTo(0.1, 9)
  })
})

describe('可见范围', () => {
  const days = tradingDays(BARS, SH)

  it('最后一天是图上最新、还没走完：横轴照整天留空（240 根）', () => {
    const picked = days.slice(1)
    expect(windowRange(picked, BARS.length, 240)).toEqual({ from: 239.5, to: days[3].first + 239 + 0.5 })
  })

  it('最后一天是走完的往日：到那天最后一根为止', () => {
    expect(windowRange(days.slice(0, 2), BARS.length, 240)).toEqual({ from: -0.5, to: 479.5 })
  })
})

describe('交易所规则', () => {
  const NOW = Date.parse('2026-12-04T10:00:00+08:00')
  const { instruments } = loadSimDirectory({ now: () => NOW })
  const stock = instruments.find((item) => item.ref === '605990.XSHG')!

  it('A 股一天 240 根 1 分钟柱；没有规则的整天 1440', () => {
    expect(dayMinutes(rulesFor(stock, NOW))).toBe(240)
    expect(dayMinutes(null)).toBe(1440)
  })

  it('补历史补到要看的首日再往前一个交易日（拿首日昨收），跳过周末', () => {
    const calendar = rulesFor(stock, NOW)?.calendar
    // 12-04（周五）往前 3 个交易日：12-02、12-03、12-04，再往前一天是 12-01。
    expect(loadStart('2026-12-04', 3, calendar, true)).toBe('2026-12-01')
    // 12-07（周一）看 1 日：要 12-04（周五）的收盘。
    expect(loadStart('2026-12-07', 1, calendar, true)).toBe('2026-12-04')
    expect(loadStart('2026-12-07', 1, undefined, false)).toBe('2026-12-06')
  })

  it('往前 / 往后挪一个交易日跳过周末；往后挪到最新一天是 null（回到最近一个交易日）', () => {
    const calendar = rulesFor(stock, NOW)?.calendar
    expect(stepDate('2026-11-30', -1, '2026-12-04', calendar, true)).toBe('2026-11-27')
    expect(stepDate('2026-11-27', 1, '2026-12-04', calendar, true)).toBe('2026-11-30')
    expect(stepDate('2026-12-03', 1, '2026-12-04', calendar, true)).toBeNull()
  })

  it('那天没有分钟线：日线也缺是停牌，日线有成交是缺数，查不到日线说不清；休市、没有日历另说（多股对比 #3005）', () => {
    const calendar = rulesFor(stock, NOW)?.calendar
    expect(missingDayReason('2026-12-02', calendar, true, false)).toBe('suspended')
    expect(missingDayReason('2026-12-02', calendar, true, true)).toBe('gap')
    expect(missingDayReason('2026-12-02', calendar, true, null)).toBe('unknown')
    expect(missingDayReason('2026-12-05', calendar, true, false)).toBe('closed')
    expect(missingDayReason('2026-12-02', undefined, false, false)).toBe('unknown')
  })

  it('那天有没有成交按日线：缺这一天要有前面的柱，且后面有柱或那天已经过完', () => {
    const daily = ['2026-12-01', '2026-12-03']
    expect(tradedOn(daily, '2026-12-03', '2026-12-04')).toBe(true)
    expect(tradedOn(daily, '2026-12-02', '2026-12-04')).toBe(false)
    // 持续停牌：后面没有日线，但那天已经过完。
    expect(tradedOn(['2026-12-02'], '2026-12-03', '2026-12-04')).toBe(false)
    expect(tradedOn(['2026-12-02'], '2026-12-04', '2026-12-04')).toBeNull()
    expect(tradedOn(daily, '2026-11-30', '2026-12-04')).toBeNull()
    expect(tradedOn([], '2026-12-02', '2026-12-04')).toBeNull()
  })

  it('跟着别的股票点的那天要精确匹配：晚于最后一根分钟线是缺这一天，不退到最后一天', () => {
    const days = tradingDays([...day('2026-12-01', 10, () => 10), ...day('2026-12-02', 10, () => 10)], SH)
    expect(pickDays(days, 1, '2026-12-03')).toMatchObject({ kind: 'ok' })
    expect(pickDays(days, 1, '2026-12-03', true)).toEqual({ kind: 'missing', target: '2026-12-03' })
  })

  it('集合竞价：收盘集合竞价那三分钟（14:57–15:00）是一段', () => {
    const bars = day('2026-12-04', 240, () => 10)
    const spans = auctionSpans(bars, tradingDays(bars, SH), stock)
    expect(spans).toEqual([[237, 239]])
    expect(auctionSpans(bars, tradingDays(bars, SH), null)).toEqual([])
  })
})

describe('午休接缝与日期写法', () => {
  it('同一天里 11:29 → 13:00 那一根是接缝；跨日不算', () => {
    const days = tradingDays(BARS, SH)
    expect(breakIndices(BARS, days).slice(0, 3)).toEqual([120, 360, 600])
  })

  it('月-日加星期；跟最新一天不同年的写全年份', () => {
    expect(shortDay('2026-12-04', WEEKDAYS)).toBe('12-04 周五')
    expect(shortDay('2025-12-04', WEEKDAYS, '2026')).toBe('2025-12-04 周四')
  })
})

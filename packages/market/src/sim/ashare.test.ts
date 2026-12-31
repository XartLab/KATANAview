// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { limitPrices, localClock, rulesFor } from '../rules'
import { dayReference } from './ashare'
import { loadSimDirectory } from './sim-feed'
import { SIM_INSTRUMENTS, SIM_VENUES, simBars, simQuote } from './sim-market'

// 模拟 A 股（#455）：午休与收盘后不出柱，昨收与涨跌停按 rules.ts，ST 用 ST 的幅度。时间都写上海时间。

const DAY = 86_400_000
/** 上海时间（UTC+8，没有夏令时）换成毫秒时间戳。 */
const sh = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const clockOf = (time: number) => localClock(time, 'Asia/Shanghai').clock
const utcDay = (date: string) => Date.parse(`${date}T00:00:00Z`)

const byName = (name: string) => SIM_INSTRUMENTS.find((item) => item.name === name)!
const MAIN_SH = byName('模拟沪主板')
const MAIN_SZ = byName('模拟深主板')
const CHINEXT = byName('模拟创业板')
const STAR = byName('模拟科创板')
const BSE = byName('模拟北交所')
const ST = byName('ST模拟主板')
/** 一字停住的最短分钟数：普通的价格波动（一分钟只动一两分钱）凑不出这么长的整段不动。 */
const STUCK_MINUTES = 30
const ASHARE = [MAIN_SH, MAIN_SZ, CHINEXT, STAR, BSE, ST]

/** 一天里全部分钟线（now 在收盘后）。 */
const dayBars = (instrument: (typeof ASHARE)[number], date: string) =>
  simBars(instrument, 'M1', { start: sh(date, '00:00'), end: sh(date, '23:59'), limit: 2000, now: sh(date, '23:59') })

describe('模拟 A 股的品种', () => {
  it('六个样本各占一个板块，ST 带标记，名字明写模拟，代码在 rules.ts 认得出的板块代码段里', () => {
    expect(ASHARE.map((item) => [item.venue, item.board, item.flags ?? []])).toEqual([
      ['XSHG', 'main', []],
      ['XSHE', 'main', []],
      ['XSHE', 'chinext', []],
      ['XSHG', 'star', []],
      ['BJSE', 'bse', []],
      ['XSHE', 'main', ['st']],
    ])
    for (const item of ASHARE) {
      expect(item.name).toMatch(/模拟/)
      expect(item.category).toBe('stocks')
      expect(item.ref).toMatch(new RegExp(`^${item.symbol}\\.(XSHG|XSHE|BJSE)$`))
    }
  })

  it('数据源声明沪、深、北三家交易所', () => {
    expect(SIM_VENUES).toEqual(expect.arrayContaining(['SIM', 'XSHG', 'XSHE', 'BJSE']))
  })

  it('目录带上这些品种和它们的行情，行情里有昨收', () => {
    const { instruments, quotes } = loadSimDirectory({ now: () => sh('2026-10-08', '10:00') })
    for (const item of ASHARE) {
      expect(instruments.find((row) => row.ref === item.ref)).toMatchObject({ board: item.board, name: item.name })
      expect(quotes.get(item.ref)?.prevClose).toBeGreaterThan(0)
    }
  })
})

describe('开市时段', () => {
  it('一个交易日 240 根分钟线：09:30–11:30 和 13:00–15:00，午休那一段没有，11:29 的下一根是 13:00', () => {
    for (const item of ASHARE) {
      const clocks = dayBars(item, '2026-10-08').map((bar) => clockOf(bar.time))
      expect(clocks).toHaveLength(240)
      expect(clocks[0]).toBe('09:30')
      expect(clocks[119]).toBe('11:29')
      expect(clocks[120]).toBe('13:00')
      expect(clocks[239]).toBe('14:59')
      expect(clocks.some((clock) => clock >= '11:30' && clock < '13:00')).toBe(false)
    }
  })

  it('午休里最新的一根还是 11:29 那一根，收盘后是 14:59 那一根，不再长新的', () => {
    for (const [clock, last] of [
      ['12:00', '11:29'],
      ['12:59', '11:29'],
      ['15:30', '14:59'],
      ['23:00', '14:59'],
    ] as const) {
      const bars = simBars(MAIN_SH, 'M1', { limit: 3, now: sh('2026-10-08', clock) })
      expect(clockOf(bars.at(-1)!.time)).toBe(last)
    }
    // 开盘前一天的最后一根（上一个交易日 10-09 是周五，这里取 10-08 盘前 → 9 月 30 日收盘）。
    const premarket = simBars(MAIN_SH, 'M1', { limit: 1, now: sh('2026-10-08', '09:20') })[0]
    expect(localClock(premarket.time, 'Asia/Shanghai')).toMatchObject({ date: '2026-09-30', clock: '14:59' })
  })

  it('周末和休市日不出柱：国庆长假 10-01 到 10-07 没有，最近的一根是节前 9 月 30 日收盘', () => {
    expect(dayBars(MAIN_SH, '2026-10-10')).toEqual([])
    expect(dayBars(MAIN_SH, '2026-10-05')).toEqual([])
    const last = simBars(MAIN_SH, 'M1', { limit: 1, now: sh('2026-10-06', '12:00') })[0]
    expect(localClock(last.time, 'Asia/Shanghai')).toMatchObject({ date: '2026-09-30', clock: '14:59' })
  })

  it('开盘前仍能取足五根日线，开盘第一毫秒才纳入今天，不越过请求起点', () => {
    const open = sh('2026-10-08', '09:30')
    const previous = simBars(MAIN_SH, 'D', { limit: 5, now: open - 1 })
    expect(previous).toHaveLength(5)
    expect(previous.at(-1)!.time).toBe(utcDay('2026-09-30'))
    const now = simBars(MAIN_SH, 'D', { limit: 5, now: open })
    expect(now.map((row) => row.time)).toEqual([...previous.slice(1).map((row) => row.time), utcDay('2026-10-08')])
    expect(simBars(MAIN_SH, 'D', { start: utcDay('2026-10-08'), limit: 5, now: open - 1 })).toEqual([])
  })

  it('大周期也跳过没开过市的桶：日线不出周末，1 小时线没有午休那一根', () => {
    const days = simBars(MAIN_SH, 'D', { limit: 10, now: sh('2026-10-12', '16:00') })
    expect(days.map((bar) => new Date(bar.time).getUTCDay()).every((weekday) => weekday >= 1 && weekday <= 5)).toBe(
      true,
    )
    expect(days).toHaveLength(10)
    const hours = simBars(MAIN_SH, 'H1', {
      start: sh('2026-10-08', '00:00'),
      end: sh('2026-10-08', '23:00'),
      limit: 50,
      now: sh('2026-10-09', '00:00'),
    })
    // 桶按 UTC 整点切，上海 09:30 在 09:00 这一桶里；12:00 那一桶（11:30 前后都空）没有。
    expect(hours.map((bar) => clockOf(bar.time))).toEqual(['09:00', '10:00', '11:00', '13:00', '14:00'])
  })

  it('加密品种不受影响：照旧 7×24，周末也有柱', () => {
    const bars = simBars(SIM_INSTRUMENTS[0], 'M1', { limit: 5, now: sh('2026-10-10', '12:00') })
    expect(bars).toHaveLength(5)
    expect(bars.at(-1)!.time).toBe(sh('2026-10-10', '12:00'))
  })
})

describe('昨收与涨跌停', () => {
  it('每天的昨收是上一个交易日最后一根的收盘价，当天所有价格都在 rules.ts 算出的涨跌停价之间', () => {
    for (const item of ASHARE) {
      let previous: number | null = null
      for (const date of ['2026-05-12', '2026-05-13', '2026-05-14', '2026-05-15', '2026-05-18', '2026-05-19']) {
        const bars = dayBars(item, date)
        const reference = dayReference(item, utcDay(date))!
        if (previous !== null) expect(reference.prevClose).toBe(previous)
        const limits = limitPrices(rulesFor(item, sh(date, '10:00'))!, reference.prevClose, 0.01)!
        expect(reference.limits).toEqual(limits)
        for (const bar of bars)
          for (const price of [bar.open, bar.high, bar.low, bar.close]) {
            expect(price).toBeGreaterThanOrEqual(limits.down)
            expect(price).toBeLessThanOrEqual(limits.up)
          }
        previous = bars.at(-1)!.close
        expect(previous).toBe(reference.close)
      }
    }
  })

  it('幅度按板块：主板 10%，创业板、科创板 20%，北交所 30%', () => {
    for (const [item, percent] of [
      [MAIN_SH, 10],
      [MAIN_SZ, 10],
      [CHINEXT, 20],
      [STAR, 20],
      [BSE, 30],
    ] as const) {
      const reference = dayReference(item, utcDay('2026-10-08'))!
      expect(reference.limits).toEqual(limitPrices({ priceLimitPercent: percent }, reference.prevClose, 0.01))
    }
  })

  it('ST 用 ST 的幅度：2026-07-06 之前主板 ST 是 5%（普通主板 10%），之后一样是 10%', () => {
    const refST = dayReference(ST, utcDay('2026-06-10'))!
    expect(refST.limits).toEqual(limitPrices({ priceLimitPercent: 5 }, refST.prevClose, 0.01))
    const refMain = dayReference(MAIN_SZ, utcDay('2026-06-10'))!
    expect(refMain.limits).toEqual(limitPrices({ priceLimitPercent: 10 }, refMain.prevClose, 0.01))
    const refAfter = dayReference(ST, utcDay('2026-07-07'))!
    expect(refAfter.limits).toEqual(limitPrices({ priceLimitPercent: 10 }, refAfter.prevClose, 0.01))
  })

  it('价格走到涨跌停价就停在那里（连着几十分钟一字不动），原始路径回来了就开板', () => {
    let longest = 0
    let reopened = 0
    for (let day = utcDay('2026-01-05'); day < utcDay('2026-06-30'); day += DAY) {
      const limits = dayReference(ST, day)?.limits
      if (!limits) continue
      const bars = simBars(ST, 'M1', { start: day, end: day + DAY - 1, limit: 2000, now: day + DAY })
      // 一根柱的开收高低全在涨（跌）停价上 = 一字停住。
      const pinned = (bar: (typeof bars)[number]) =>
        [bar.open, bar.high, bar.low, bar.close].every((price) => price === limits.up) ||
        [bar.open, bar.high, bar.low, bar.close].every((price) => price === limits.down)
      let run = 0
      for (const bar of bars) {
        if (pinned(bar)) run += 1
        else {
          // 停住一阵之后又离开了涨跌停价 = 开板。
          if (run >= STUCK_MINUTES) reopened += 1
          run = 0
        }
        longest = Math.max(longest, run)
      }
    }
    expect(longest).toBeGreaterThanOrEqual(STUCK_MINUTES)
    expect(reopened).toBeGreaterThan(0)
  })

  it('行情里带昨收，涨跌幅按昨收算；盘前看到的是上一个交易日收盘的样子', () => {
    const quote = simQuote(MAIN_SH, sh('2026-10-08', '10:00'))!
    const reference = dayReference(MAIN_SH, utcDay('2026-10-08'))!
    expect(quote.prevClose).toBe(reference.prevClose)
    expect(quote.changePercent).toBeCloseTo(((quote.last - reference.prevClose) / reference.prevClose) * 100, 9)
    expect(quote.last).toBe(simBars(MAIN_SH, 'M1', { limit: 1, now: sh('2026-10-08', '10:00') })[0].close)
    const premarket = simQuote(MAIN_SH, sh('2026-10-09', '08:00'))!
    expect(premarket.last).toBe(reference.close)
    expect(premarket.prevClose).toBe(reference.prevClose)
    expect(simQuote(SIM_INSTRUMENTS[0], sh('2026-10-08', '10:00'))!.prevClose).toBeUndefined()
  })

  it('昨收是逐日滚动的，不同交易日不同', () => {
    const days = ['2026-05-12', '2026-05-13', '2026-05-14', '2026-06-01', '2026-06-02', '2026-06-03', '2026-09-30']
    const prevCloses = days.map((date) => dayReference(MAIN_SH, utcDay(date))!.prevClose)
    expect(new Set(prevCloses).size).toBeGreaterThan(5)
  })
})

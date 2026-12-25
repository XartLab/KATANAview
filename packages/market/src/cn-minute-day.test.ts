// SPDX-License-Identifier: AGPL-3.0-only
// A 股一个交易日的分钟柱齐不齐（#3031）：cn-minute-day.vectors.json 是金样例，以后搬 Rust 照它对数。
// 样例里的柱用北京时间的开盘时刻写（HH:MM），"full" / "morning" / "afternoon" 是按模板展开的整天、上午、下午。
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/chart/datafeed'
import {
  barsPerDay,
  beijingMidnight,
  checkMinuteDay,
  checkMinuteRange,
  CN_MINUTE_PERIODS,
  mergeOpeningAuction,
  minuteSlots,
  type CnMinutePeriod,
} from './cn-minute-day'
import vectors from './cn-minute-day.vectors.json'

const MINUTE = 60_000
const hhmm = (slot: number) => `${String(Math.floor(slot / 60)).padStart(2, '0')}:${String(slot % 60).padStart(2, '0')}`
const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)

type BarsSpec = string | readonly string[] | { drop?: readonly string[]; add?: readonly string[] }

function expand(date: string, minutes: CnMinutePeriod, spec: BarsSpec): number[] {
  const all = minuteSlots(minutes).map(hhmm)
  let clocks: string[]
  if (spec === 'full') clocks = all
  else if (spec === 'morning') clocks = all.filter((clock) => clock < '12:00')
  else if (spec === 'afternoon') clocks = all.filter((clock) => clock > '12:00')
  else if (Array.isArray(spec)) clocks = [...spec]
  else {
    const { drop = [], add = [] } = spec as { drop?: readonly string[]; add?: readonly string[] }
    clocks = [...all.filter((clock) => !drop.includes(clock)), ...add]
  }
  return clocks.map((clock) => at(date, clock))
}

const barOf = ([stamp, open, high, low, close, volume]: (string | number)[]): Bar => ({
  time: at(String(stamp).slice(0, 10), String(stamp).slice(11)),
  open: Number(open),
  high: Number(high),
  low: Number(low),
  close: Number(close),
  volume: Number(volume),
})

describe('A 股分钟线的交易时段模板', () => {
  it.each(CN_MINUTE_PERIODS)('%i 分钟：每天的根数与首末两根由时段推出', (minutes) => {
    expect(barsPerDay(minutes)).toBe(vectors.perDay[String(minutes) as keyof typeof vectors.perDay])
    const slots = minuteSlots(minutes).map(hhmm)
    expect([slots[0], slots.at(-1)]).toEqual(vectors.firstLast[String(minutes) as keyof typeof vectors.firstLast])
    // 午休 11:30–13:00 里没有柱开盘
    expect(slots.filter((clock) => clock >= '11:30' && clock < '13:00')).toEqual([])
  })
})

describe('一个交易日齐不齐', () => {
  it.each(vectors.days)('$name', ({ date, minutes, now, bars, expect: want }) => {
    const verdict = checkMinuteDay(
      date,
      minutes as CnMinutePeriod,
      expand(date, minutes as CnMinutePeriod, bars as BarsSpec),
      Date.parse(now),
    )
    expect(verdict).toMatchObject(want)
    if (verdict.status === 'partial') expect(verdict.reason).not.toBe('')
  })
})

describe('开盘集合竞价那根并进第一根', () => {
  it.each(vectors.auction)('$name', ({ bars, expect: want }) => {
    expect(mergeOpeningAuction(bars.map(barOf))).toEqual(want.map(barOf))
  })
})

describe('一个缓存块（可跨几天）能不能整块存', () => {
  it.each(vectors.ranges)('$name', ({ start, end, minutes, now, days, expect: want }) => {
    const period = minutes as CnMinutePeriod
    const bars = days.flatMap((date) => expand(date, period, 'full')).map((time) => ({ time }))
    const verdict = checkMinuteRange(Date.parse(start), Date.parse(end), period, bars, Date.parse(now))
    if (want.ok) expect(verdict).toEqual({ ok: true })
    else {
      expect(verdict).toMatchObject({ ok: false, date: want.date, verdict: { status: want.status } })
      expect(verdict.ok === false && verdict.reason.startsWith(want.date!)).toBe(true)
    }
  })

  it('块外的柱（落在块没摸到交易时段的那天）算多', () => {
    const start = Date.parse('2026-12-21T00:00:00Z')
    const end = Date.parse('2026-12-22T00:00:00Z')
    const bars = [...expand('2026-12-21', 5, 'full'), beijingMidnight('2026-12-22') + 2 * 60 * MINUTE].map((time) => ({
      time,
    }))
    expect(checkMinuteRange(start, end, 5, bars, Date.parse('2026-12-23T10:00:00+08:00')).ok).toBe(false)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { daySummaries, dayPrevClose } from '../panels/chart/intraday/intraday-days'
import { loadCardBars } from './adapters/RpsHoverCard'
import { dayCandles } from './index-charts'
import { intradayShape } from './rps-card'
import { barPoints, peersOf } from './stock-rail-model'

const day = '2026-06-02'
const bar = (time: number, close: number, prevClose: number) => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
  prevClose,
})
const daily = [bar(Date.parse('2026-06-01'), 10, 10), bar(Date.parse(day), 9.69, 9.5)]
const clocks = ['09:31', '11:30', '13:01', '15:00']
// 服务给的分钟 K 线记的是这一分钟的开始，界面显示的是它的收盘时刻。
const minutes = clocks.map((time) => bar(Date.parse(`${day}T${time}:00+08:00`) - 60_000, 9.69, 9.5))

it('除息日基线、标签、股票栏、RPS 和日 K 都按 9.50 显示 +2%', () => {
  const bars = [daily[0], ...minutes]
  const pick = { date: day, first: 1, last: 4 }
  expect.soft(dayPrevClose(bars, pick)).toBe(9.5)
  expect.soft(dayPrevClose(bars, pick, { date: '2026-06-03', price: 8 })).toBe(9.5)
  const values = [
    daySummaries(bars, [pick])[0].change,
    barPoints(minutes, daily, day)[0].value! / 100,
    intradayShape(minutes, daily, 240, 40).change! / 100,
    dayCandles([
      { ...daily[0], date: '2026-06-01' },
      { ...daily[1], date: day, changePercent: 0.02 },
    ])[1].change,
  ]
  for (const value of values) expect.soft(value).toBeCloseTo(0.02)
})
it('后复权的柱只跟自带的昨收比，不混报价里没复权的昨收', () => {
  const pick = { date: day, first: 1, last: 4 }
  const scaled = [daily[0], ...minutes].map((b) => ({ ...b, close: b.close * 8, prevClose: (b.prevClose ?? 0) * 8 }))
  expect(dayPrevClose(scaled, pick, { date: day, price: 9.5 })).toBe(76)
  expect(daySummaries(scaled, [pick], { date: day, price: 9.5 })[0].change).toBeCloseTo(0.02)
})
it('上游 M1 结束时间经开盘时间入库再还原到股票栏和 RPS', () => {
  expect.soft(barPoints(minutes, daily, day).map((p) => p.time)).toEqual(clocks)
  expect(
    intradayShape(minutes, daily, 240, 40)
      .line.split(' ')
      .map((p) => Number(p.split(',')[0])),
  ).toEqual([1, 120, 121, 240])
})
it('复盘同题材只借用异日成分名单，按当日涨幅排序', () => {
  const empty = { status: 'ready' as const, rows: [] }
  const tables = {
    day,
    today: empty,
    previous: empty,
    pools: [{ ...empty, rows: [{ symbol: 'B', changePercent: 2 }] }],
  }
  const focus = { status: 'ready' as const, name: '题材', basis: 'board' as const, members: new Set(['A', 'B', 'C']) }
  for (const asOf of [Date.parse('2026-06-03'), Date.parse(day)]) {
    const extra = { ...empty, asOf, rows: [{ symbol: 'C', name: '丙', changePercent: 8 }] }
    expect(peersOf('A', tables, [extra], focus)?.list.map((p) => p.change)).toEqual(
      asOf === Date.parse(day) ? [8, 2] : [2, null],
    )
  }
})
it.each([day, null])('活动日与最新缓存随切股及跨日刷新 %s', async (date) => {
  vi.useFakeTimers()
  try {
    let snapshot = bar(Date.parse(day), 10, 10)
    const source = { id: 'clock-' + date, feed: () => ({ getBars: async () => [snapshot] }) } as unknown as Parameters<
      typeof loadCardBars
    >[0]
    const read = (symbol: string) => loadCardBars(source, symbol, date)
    vi.setSystemTime(new Date(day + 'T10:00:00+08:00'))
    await read('A')
    await read('B')
    vi.setSystemTime(new Date(day + 'T14:00:00+08:00'))
    snapshot = { ...snapshot, high: 12, close: 11, volume: 100 }
    expect.soft(await read('A')).toEqual({ daily: [snapshot], minutes: [snapshot] })
    vi.setSystemTime(new Date('2026-06-03T10:00:00+08:00'))
    if (date === null) snapshot = bar(Date.parse('2026-06-03'), 13, 11)
    const next = await read('A')
    expect(next.daily).toEqual([snapshot])
    if (date) expect((await read('A')).daily).toBe(next.daily)
  } finally {
    vi.useRealTimers()
  }
})

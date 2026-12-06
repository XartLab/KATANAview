// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_AUCTION_BASE } from '@katanaview/market/wire/cn/auction-base'
import { auctionBaseDate, auctionBaseTable } from './auction-base.ts'
import { buildMatrix, STATE } from './day-bars-calc.ts'
import type { DayFile, DayRow } from './day-bars.ts'

// 竞价基准（#2762）：由日线存档算 D−1 收盘、日均成交额与昨日连板；D−1 没存档回原因；日期默认同 cn.auction。

const CALENDAR = ['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-28', '2026-09-29']
const row = (ref: string, close: number, amount: number): DayRow => [
  ref,
  ref,
  close,
  close,
  close,
  close,
  close,
  1e6,
  amount,
]

function files(skip: Record<string, string[]> = {}): DayFile[] {
  return CALENDAR.map((date, at) => ({
    date,
    rows: [
      row('600001.XSHG', 10 + at, (at + 1) * 1e8),
      ...(skip['600002.XSHG']?.includes(date) ? [] : [row('600002.XSHG', 20, 2e8)]),
      // 存档开头之后才有行情的新股：上市日取第一天有行情的交易日。
      ...(at >= 3 ? [row('600003.XSHG', 30, 4e8)] : []),
    ],
  }))
}

describe('竞价基准 cn.auctionBase', () => {
  it('D−1 收盘、昨日成交额、五天日均、昨日连板', () => {
    const matrix = buildMatrix(CALENDAR, files({ '600002.XSHG': ['2026-09-24'] }))
    // 600001 最后两天收在涨停；600002 中间缺一天。
    const states = matrix.series.map((series) =>
      Uint8Array.from(CALENDAR, (_, at) => (series.ref === '600001.XSHG' && at >= 3 ? STATE.up : STATE.none)),
    )
    const table = auctionBaseTable(matrix, states, '2026-09-30', 0)
    expect(table.dataset).toBe(CN_AUCTION_BASE.id)
    expect(table.asOf).toBe(Date.parse('2026-09-29T15:00:00+08:00'))
    expect(table.rows).toEqual([
      {
        symbol: '600001.XSHG',
        name: '600001.XSHG',
        prevClose: 14,
        prevAmount: 5e8,
        avgAmount5: 3e8,
        prevStreak: 2,
        listedOn: null,
      },
      {
        symbol: '600002.XSHG',
        name: '600002.XSHG',
        prevClose: 20,
        prevAmount: 2e8,
        avgAmount5: null,
        prevStreak: 0,
        listedOn: null,
      },
      {
        symbol: '600003.XSHG',
        name: '600003.XSHG',
        prevClose: 30,
        prevAmount: 4e8,
        avgAmount5: null,
        prevStreak: 0,
        listedOn: '2026-09-28',
      },
    ])
  })

  it('D−1 没有存档回原因，不拿更早的一天顶', () => {
    const matrix = buildMatrix(CALENDAR, files().slice(0, 4))
    expect(() => auctionBaseTable(matrix, [], '2026-09-30', 0)).toThrow(/2026-09-29 没有全市场日线存档/)
  })

  it('日期：不写同 cn.auction；09:25 之前点名要今天的也给；以后的日子与非交易日回原因', () => {
    const morning = Date.parse('2026-09-30T09:00:00+08:00')
    expect(auctionBaseDate(undefined, morning)).toBe('2026-09-29')
    expect(auctionBaseDate('2026-09-30', morning)).toBe('2026-09-30')
    expect(() => auctionBaseDate('2026-10-09', morning)).toThrow(/还没到/)
    expect(() => auctionBaseDate('2026-09-26', morning)).toThrow(/不是交易日/)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { auctionCloseInput, auctionCloseReady, earliestStale, eventsOf, recapInput, seriesOf } from './recap-model'

// 复盘四段（#2704）取数到纯函数输入：只用那一天的数（PIT），query 的小数换回百分数。
const at = (text: string) => Date.parse(`${text}+08:00`)

describe('复盘四段的输入（#2704）', () => {
  const rows = [
    // 前一天的行混在表里（上游或缓存给了两天）：不能进 12-04 的四段。
    {
      symbol: '000001.XSHG',
      time: at('2026-12-03T15:00:00'),
      price: 90,
      changePercent: -0.1,
      cumAmount: 1,
      prevCumAmount: 1,
    },
    {
      symbol: '000001.XSHG',
      time: at('2026-12-04T09:31:00'),
      price: 101,
      changePercent: 0.01,
      cumAmount: 20,
      prevCumAmount: 10,
    },
    {
      symbol: '000001.XSHG',
      time: at('2026-12-04T09:30:00'),
      price: 100.5,
      changePercent: 0.005,
      cumAmount: 10,
      prevCumAmount: 8,
    },
    {
      symbol: '399106.XSHE',
      time: at('2026-12-04T09:30:00'),
      price: 50,
      changePercent: 0,
      cumAmount: 5,
      prevCumAmount: 4,
    },
  ]

  it('分时只留那一天、那个品种的点，按时刻排；昨收由价与涨跌幅（小数）反推', () => {
    const series = seriesOf(rows, '000001.XSHG', '2026-12-04')
    expect(series.points).toEqual([
      { minute: 570, price: 100.5, cumAmount: 10, prevCumAmount: 8 },
      { minute: 571, price: 101, cumAmount: 20, prevCumAmount: 10 },
    ])
    expect(series.prevClose).toBeCloseTo(100, 9)
    expect(seriesOf(rows, '000001.XSHG', '2026-12-05').points).toEqual([])
  })

  it('表里有 prevClose 列（#2661）就用它，不反推', () => {
    expect(seriesOf([{ ...rows[1], prevClose: 99.9 }], '000001.XSHG', '2026-12-04').prevClose).toBe(99.9)
  })

  it('异动：别的日子的表给 null（不知道），不当成 0；空表看取数时刻在不在那一天；类别与涨跌幅换过来', () => {
    const seal = {
      time: at('2026-12-04T10:15:00'),
      symbol: '605990.XSHG',
      name: '甲',
      type: 'limit_up_seal',
      changePercent: 0.1,
    }
    const other = { ...seal, type: 'large_buy' }
    expect(eventsOf([seal, other], '2026-12-04', null)).toEqual([
      { second: 10 * 3600 + 15 * 60, kind: 'seal', symbol: '605990.XSHG', name: '甲', changePercent: 10 },
    ])
    expect(eventsOf([seal], '2026-12-03', null)).toBeNull()
    expect(eventsOf([], '2026-12-04', at('2026-12-04T20:00:00'))).toEqual([])
    expect(eventsOf([], '2026-12-03', at('2026-12-04T20:00:00'))).toBeNull()
  })

  it('三个指数与两条成交线都按那一天取；异动取不到（null）原样传', () => {
    const input = recapInput(rows, null, null, '2026-12-04')
    expect(input.indices.map((series) => series.symbol)).toEqual(['000001.XSHG', '399001.XSHE', '399006.XSHE'])
    expect(input.turnover.map((series) => series.points.length)).toEqual([2, 1])
    expect(input.events).toBeNull()
  })

  it('竞价对照：小数换回百分数，涨停池取不到是 null', () => {
    const input = auctionCloseInput(
      [{ symbol: 'A', name: '', changePercent: 0.05, amount: 3 }],
      [{ symbol: 'A', changePercent: -0.02 }],
      null,
      10,
    )
    expect(input.auction).toEqual([{ symbol: 'A', name: 'A', changePercent: 5, amount: 3 }])
    expect(input.close.get('A')).toBe(-2)
    expect(input.limitUp).toBeNull()
  })
})

describe('停更与收盘定稿（#2707 评审）', () => {
  const problem = { id: 'x', message: '取不到' }
  it('几张表里取停得最早的那张；都没停是 null', () => {
    const fresh = { rows: [] }
    const late = { rows: [], stale: { at: 2_000, reason: problem } }
    const early = { rows: [], stale: { at: 1_000, reason: problem } }
    expect(earliestStale(fresh, undefined, null)).toBeNull()
    expect(earliestStale(fresh, late, early)).toEqual(early.stale)
  })

  it('竞价对照：当天 09:15 到 15:05 之间不对照（快照还是盘中的）；之前、之后与往日照常', () => {
    expect(auctionCloseReady(null, at('2026-12-04T10:30:00'))).toBe(false)
    expect(auctionCloseReady('2026-12-04', at('2026-12-04T15:04:00'))).toBe(false)
    expect(auctionCloseReady(null, at('2026-12-04T15:05:00'))).toBe(true)
    expect(auctionCloseReady(null, at('2026-12-04T09:00:00'))).toBe(true)
    expect(auctionCloseReady('2026-12-03', at('2026-12-04T10:30:00'))).toBe(true)
    // 周六：不是交易日，取到的是上一个交易日收盘后的数。
    expect(auctionCloseReady(null, at('2026-12-05T10:30:00'))).toBe(true)
  })
})

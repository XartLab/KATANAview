// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { filterSignalRows, parsePicks, quoteSort, signalCounts, speedBoard } from './intraday-model'

const rows = [
  { symbol: 'A', signals: 'limitUp,newHigh,volumeSurge' },
  { symbol: 'B', signals: 'broken' },
  { symbol: 'C', signals: 'newLow,volumeSurge' },
  { symbol: 'D', signals: 'bogus' },
]

describe('盘中异动三件的纯函数', () => {
  it('芯片多选是「或」：命中任何一种就留；没选是全部；计数是整张表的', () => {
    expect(filterSignalRows(rows, []).map((row) => row.symbol)).toEqual(['A', 'B', 'C', 'D'])
    expect(filterSignalRows(rows, ['volumeSurge']).map((row) => row.symbol)).toEqual(['A', 'C'])
    expect(filterSignalRows(rows, ['broken', 'newLow']).map((row) => row.symbol)).toEqual(['B', 'C'])
    expect(signalCounts(rows)).toEqual({
      limitUp: 1,
      broken: 1,
      recovery: 0,
      limitDown: 0,
      newHigh: 1,
      newLow: 1,
      volumeSurge: 2,
    })
    expect(parsePicks('limitUp,nope,newLow')).toEqual(['limitUp', 'newLow'])
    expect(parsePicks(undefined)).toEqual([])
  })

  it('涨速榜：只留有涨速的，涨速榜从高到低、跌速榜从低到高；样本时长取最少到最多；都没有时给攒了几分钟', () => {
    const speed = [
      { symbol: 'A', speed: 1.2, sampleMinutes: 5 },
      { symbol: 'B', speed: -3, sampleMinutes: 6 },
      { symbol: 'C', speed: null, sampleMinutes: 2 },
      { symbol: 'D', speed: 0.4, sampleMinutes: 5 },
    ]
    expect(speedBoard(speed, 'up').rows.map((row) => row.symbol)).toEqual(['A', 'D', 'B'])
    expect(speedBoard(speed, 'down').rows.map((row) => row.symbol)).toEqual(['B', 'D', 'A'])
    expect(speedBoard(speed, 'up').span).toEqual({ min: 5, max: 6 })
    expect(speedBoard(speed, 'up').pending).toBeNull()
    expect(speedBoard([{ symbol: 'C', speed: null, sampleMinutes: 3 }], 'up')).toEqual({
      rows: [],
      span: null,
      pending: 3,
    })
  })

  it('行情明细的排序：认识的列照用，不认识的回到涨跌幅从高到低', () => {
    expect(quoteSort('amount', 'asc')).toEqual({ id: 'amount', desc: false })
    expect(quoteSort('evil', undefined)).toEqual({ id: 'changePercent', desc: true })
  })
})

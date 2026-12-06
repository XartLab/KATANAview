// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { filterSignalRows, moveFeedOf, parsePicks, quoteSort, signalCounts, speedBoard } from './intraday-model'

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

  it('时间流换成 MoveFeed 的条目：钟点按北京时间、涨跌幅换回百分数、四组换成色调；没有时刻或类型的行不要', () => {
    const { items, types } = moveFeedOf([
      {
        time: Date.parse('2026-10-15T01:31:02Z'),
        name: '甲',
        symbol: '600001.XSHG',
        type: 'rocket_launch',
        typeName: '火箭发射',
        kind: 'up',
        changePercent: 0.065,
      },
      {
        time: Date.parse('2026-10-15T05:00:00Z'),
        name: '乙',
        symbol: '000001.XSHE',
        type: 'limit_up_seal',
        typeName: '封涨停板',
        kind: 'limit',
        changePercent: null,
      },
      { time: null, name: '丙', type: 'gap_up' },
    ])
    expect(items).toEqual([
      expect.objectContaining({
        time: '09:31:02',
        name: '甲',
        code: '600001',
        symbol: '600001.XSHG',
        type: 'rocket_launch',
        value: 6.5,
      }),
      expect.objectContaining({ time: '13:00:00', code: '000001', value: null }),
    ])
    expect(items[0]!.value).toBeCloseTo(6.5, 9)
    expect(types).toEqual([
      { key: 'rocket_launch', label: '火箭发射', tone: 'up' },
      { key: 'limit_up_seal', label: '封涨停板', tone: 'board' },
      { key: 'gap_up', label: 'gap_up', tone: 'volume' },
    ])
  })
})

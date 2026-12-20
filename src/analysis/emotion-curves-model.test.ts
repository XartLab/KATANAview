// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  canExpand,
  candlesOn,
  DEFAULT_CURVES,
  daysOf,
  membersOf,
  panesOf,
  parseCurves,
  parseIndexes,
  parseWindow,
  rangeOf,
  runsOf,
} from './emotion-curves-model'

const at = (date: string) => Date.parse(`${date}T15:00:00+08:00`)

describe('情绪走势件的模型（#2703）', () => {
  it('曲线参数：认不出的丢掉，一条都没有回默认四条；指数最多 3 个；区间只认 30 / 90 / 180 / 全部', () => {
    expect(parseCurves('bigLoss,nope,bigLoss,sealRate')).toEqual(['bigLoss', 'sealRate'])
    expect(parseCurves('')).toEqual(DEFAULT_CURVES)
    expect(parseIndexes('000001.XSHG,399001.XSHE,000001.XSHG,399006.XSHE,000688.XSHG')).toEqual([
      '000001.XSHG',
      '399001.XSHE',
      '399006.XSHE',
    ])
    expect([parseWindow('90'), parseWindow('7'), parseWindow(undefined)]).toEqual(['90', '30', '30'])
  })

  it('按单位分栏：板数、家数、比例各一栏，次序固定，空的不出', () => {
    expect(panesOf(['sealRate', 'bigLoss', 'pressureHeight'])).toEqual([
      { unit: 'tier', keys: ['pressureHeight'] },
      { unit: 'count', keys: ['bigLoss'] },
      { unit: 'ratio', keys: ['sealRate'] },
    ])
  })

  it('PIT 第二道：联动交易日之后的行不画（服务没截时界面也不画「将来」）；从早到晚排', () => {
    const rows = [
      { date: '2026-11-20', bigLoss: 9 },
      { date: '2026-11-18', bigLoss: 3, missing: '' },
      { date: '2026-11-19', bigLoss: null, missing: 'no archive' },
    ]
    expect(daysOf(rows, '2026-11-19').map((day) => [day.date, day.values.bigLoss, day.missing])).toEqual([
      ['2026-11-18', 3, null],
      ['2026-11-19', null, 'no archive'],
    ])
    expect(daysOf(rows, null).map((day) => day.date)).toEqual(['2026-11-18', '2026-11-19', '2026-11-20'])
  })

  it('指数日 K 对到横轴每一天：没有的那天是 null，横轴最后一天之后的丢掉（PIT）', () => {
    const bar = (date: string, close: number) => ({
      time: at(date),
      open: close,
      high: close + 1,
      low: close - 1,
      close,
    })
    const candles = candlesOn(
      [bar('2026-11-17', 3000), bar('2026-11-19', 3010), bar('2026-11-20', 3100)],
      ['2026-11-17', '2026-11-18', '2026-11-19'],
    )
    expect(candles.map((candle) => candle?.close ?? null)).toEqual([3000, null, 3010])
  })

  it('线遇到缺数就断开，不连过去、不当 0；纵轴含 0、全是同一个数时撑开', () => {
    expect(runsOf([1, 2, null, 4])).toEqual([
      [
        [0, 1],
        [1, 2],
      ],
      [[3, 4]],
    ])
    expect(rangeOf([null, null], true)).toBeNull()
    const [low, high] = rangeOf([0, 0], true)!
    expect(low).toBe(0)
    expect(high).toBeGreaterThan(0)
  })

  it('能不能点开看清单空不空：压力高度 0 但有跌停或大面时能点，都没有不能点，没数不能点', () => {
    const [day] = daysOf([{ date: '2026-11-20', pressureHeight: 0, bigLoss: 0, bigGain: 2, limitDown: 1 }], null)
    expect(canExpand(day!, 'pressure')).toBe(true)
    expect(canExpand(day!, 'bigLoss')).toBe(false)
    expect(canExpand(day!, 'bigGain')).toBe(true)
    const [none] = daysOf([{ date: '2026-11-20', pressureHeight: 0, bigLoss: 0, limitDown: 0 }], null)
    expect(canExpand(none!, 'pressure')).toBe(false)
    const [gap] = daysOf([{ date: '2026-11-20', pressureHeight: null, bigLoss: null, limitDown: 4 }], null)
    expect(canExpand(gap!, 'pressure')).toBe(false)
  })

  it('点开的票：大面按回撤从大到小；压力高度是大面或收跌停的，按昨日连板从高到低；不是那天的明细不给', () => {
    const rows = [
      { symbol: 'd', date: '2026-11-20', bigLoss: true, limitDownClose: false, prevStreak: 0, drawdownPercent: 0.3 },
      { symbol: 'a', date: '2026-11-20', bigLoss: true, limitDownClose: false, prevStreak: 1, drawdownPercent: 0.1 },
      { symbol: 'b', date: '2026-11-20', bigLoss: false, limitDownClose: true, prevStreak: 4 },
      { symbol: 'c', date: '2026-11-20', bigGain: true, prevStreak: 0 },
    ]
    expect(membersOf(rows, 'bigLoss', '2026-11-20').map((row) => row.symbol)).toEqual(['d', 'a'])
    expect(membersOf(rows, 'bigGain', '2026-11-20').map((row) => row.symbol)).toEqual(['c'])
    expect(membersOf(rows, 'pressure', '2026-11-20').map((row) => row.symbol)).toEqual(['b', 'a', 'd'])
    expect(membersOf(rows, 'bigLoss', '2026-11-19')).toEqual([])
  })
})

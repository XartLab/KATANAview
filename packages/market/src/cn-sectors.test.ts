// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnBoardLeaderRows, cnBoardRotationRows, leaderScore } from './cn-sectors'

describe('龙头分（照 tick-stock-panel 的 leaderScore，#2645）', () => {
  it('金样例：涨 5%、换手 8%、成交 12 亿、流通 450 亿、量比 2.2、2 连板 = 67.58（用 TSP 原式按小数涨幅算出的数）', () => {
    const { score, parts } = leaderScore({
      changePercent: 5,
      turnoverRate: 8,
      amount: 1.2e9,
      floatMarketCap: 4.5e10,
      volumeRatio: 2.2,
      streak: 2,
    })
    expect(score).toBeCloseTo(67.5814, 3)
    expect(parts.momentum).toBeCloseTo(0.58333, 4)
    expect(parts.turnover).toBeCloseTo(0.63985, 4)
    expect(parts.volume).toBeCloseTo(0.3, 6)
    expect(parts.streak).toBeCloseTo(0.4, 6)
  })

  it('每项截在 0–1：到顶是 100 分；全缺按 TSP 的默认补（量比 1、其余 0），动能还有 (0 + 2%) ÷ 12%', () => {
    const top = leaderScore({
      changePercent: 20,
      turnoverRate: 60,
      amount: 5e10,
      floatMarketCap: 1e12,
      volumeRatio: 9,
      streak: 8,
    })
    expect(top.score).toBeCloseTo(100, 6)
    const none = leaderScore({
      changePercent: null,
      turnoverRate: null,
      amount: null,
      floatMarketCap: null,
      volumeRatio: null,
      streak: null,
    })
    expect(none.score).toBeCloseTo((0.02 / 0.12) * 35, 6)
    expect(none.parts.volume).toBe(0)
  })

  it('成分配上量比与连板：按分排、rank 从 1 起，流通市值缺时用总市值，缺的输入写进 missing', () => {
    const rows = cnBoardLeaderRows(
      [
        { symbol: 'A.XSHG', name: '甲', changePercent: 1, turnoverRate: 2, amount: 1e8, floatMarketCap: 1e9 },
        {
          symbol: 'B.XSHE',
          name: '乙',
          changePercent: 10,
          turnoverRate: 9,
          amount: 3e9,
          floatMarketCap: null,
          marketCap: 8e10,
        },
      ],
      (symbol) => (symbol === 'B.XSHE' ? 3 : null),
      (symbol) => (symbol === 'B.XSHE' ? 2 : 0),
    )
    expect(rows.map((row) => [row.rank, row.symbol])).toEqual([
      [1, 'B.XSHE'],
      [2, 'A.XSHG'],
    ])
    expect(rows[0]).toMatchObject({ floatMarketCap: 8e10, streak: 2, volumeRatio: 3, missing: null })
    expect(rows[1]).toMatchObject({ volumeRatio: null, volumePart: 0, missing: 'volumeRatio' })
    const parts = rows[0]!
    const weighted =
      (parts.momentumPart as number) * 0.35 +
      (parts.turnoverPart as number) * 0.22 +
      (parts.amountPart as number) * 0.18 +
      (parts.capPart as number) * 0.15 +
      (parts.volumePart as number) * 0.07 +
      (parts.streakPart as number) * 0.03
    expect(weighted).toBeCloseTo(parts.leaderScore as number, 0)
  })
})

describe('板块轮动矩阵（照 tick-stock-panel 的 build_rps_rotation，#2645）', () => {
  it('每天各自按涨跌幅排，同涨跌幅按名字；缺涨跌幅的不排；没数据的那天留一行写原因', () => {
    const rows = cnBoardRotationRows([
      {
        date: '2026-12-01',
        rows: [
          { code: 'a', name: '乙', changePercent: 1, netInflow: 5 },
          { code: 'b', name: '甲', changePercent: 1, netInflow: 6 },
          { code: 'c', name: '丙', changePercent: 3, netInflow: 7 },
          { code: 'd', name: '丁', changePercent: null },
        ],
      },
      { date: '2026-12-02', missing: 'not archived' },
    ])
    expect(rows.filter((row) => row.date === '2026-12-01').map((row) => [row.rank, row.name, row.count])).toEqual([
      [1, '丙', 3],
      [2, '甲', 3],
      [3, '乙', 3],
    ])
    expect(rows.at(-1)).toMatchObject({ date: '2026-12-02', rank: null, name: null, count: 0, missing: 'not archived' })
  })
})

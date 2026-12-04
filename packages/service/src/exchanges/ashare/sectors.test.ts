// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { createSeriesStore } from './day-series.ts'
import { createSectors } from './sectors.ts'

// 板块分析（#2645）：轮动矩阵的往日读日序列存档、今天问上游、没存的日子写原因；龙头配快照量比与梯队连板，快照取不到也给表。

/** 2026-12-04（周五）北京时间 20:00：收盘后，今天是交易日。 */
const NOW = Date.parse('2026-12-04T12:00:00Z')
const table = (dataset: string, rows: DatasetRow[]): DatasetTable => ({
  dataset,
  asOf: NOW,
  availableAt: NOW,
  source: { provider: 'test', fallback: false },
  rows,
})
const boards = (a: number, b: number) => [
  { code: 'x', name: '甲', changePercent: a, netInflow: 1 },
  { code: 'y', name: '乙', changePercent: b, netInflow: 2 },
]

describe('板块轮动矩阵（服务端）', () => {
  it('今天问上游，往日读存档，没存的日子整列空着写原因（存档里记着失败原因就写它）', async () => {
    const series = createSeriesStore({})
    await series.put('2026-12-03', 'cn.fundFlow.concept', { fetchedAt: NOW, table: table('cn.fundFlow', boards(1, 2)) })
    await series.fail({ date: '2026-12-01', key: 'cn.fundFlow.concept', at: NOW, reason: '上游 502', attempts: 3 })
    const sectors = createSectors({
      fundFlow: async () => table('cn.fundFlow', boards(5, -1)),
      members: async () => table('cn.boardMembers', []),
      snapshot: async () => table('cn.snapshot', []),
      ladder: async () => table('cn.ladder', []),
      series,
      now: () => NOW,
    })
    const result = await sectors.rotation('concept', 7, undefined)
    const dates = [...new Set(result.rows.map((row) => row.date))]
    expect(dates).toHaveLength(7)
    expect(dates.at(-1)).toBe('2026-12-04')
    const of = (date: string) => result.rows.filter((row) => row.date === date)
    expect(of('2026-12-04').map((row) => row.name)).toEqual(['甲', '乙'])
    expect(of('2026-12-03').map((row) => row.name)).toEqual(['乙', '甲'])
    expect(of('2026-12-02')).toEqual([
      expect.objectContaining({ name: null, missing: expect.stringContaining('没有') }),
    ])
    expect(of('2026-12-01')[0]?.missing).toContain('上游 502')
  })
})

describe('板块龙头（服务端）', () => {
  it('配上快照的量比与梯队封住的连板；快照取不到时量比按缺算、表照给', async () => {
    const members = [
      { symbol: 'A.XSHG', name: '甲', changePercent: 10, turnoverRate: 5, amount: 1e9, floatMarketCap: 2e10 },
      { symbol: 'B.XSHE', name: '乙', changePercent: 2, turnoverRate: 5, amount: 1e9, floatMarketCap: 2e10 },
    ]
    const make = (snapshot: () => Promise<DatasetTable>) =>
      createSectors({
        fundFlow: async () => table('cn.fundFlow', []),
        members: async () => table('cn.boardMembers', members),
        snapshot,
        ladder: async () =>
          table('cn.ladder', [
            { symbol: 'A.XSHG', status: 'sealed', tier: 3 },
            { symbol: 'B.XSHE', status: 'broken', tier: 2 },
          ]),
        now: () => NOW,
      })
    const ok = await make(async () => table('cn.snapshot', [{ symbol: 'A.XSHG', volumeRatio: 2 }])).leaders('gn_x')
    expect(ok.dataset).toBe('cn.boardLeaders')
    expect(ok.rows.map((row) => [row.symbol, row.streak, row.volumeRatio])).toEqual([
      ['A.XSHG', 3, 2],
      ['B.XSHE', 0, null],
    ])
    const down = await make(() => Promise.reject(new Error('快照断了'))).leaders('gn_x')
    expect(down.rows.every((row) => row.volumeRatio === null)).toBe(true)
    expect((await make(async () => table('cn.snapshot', [])).leaders('')).rows).toEqual([])
  })
})

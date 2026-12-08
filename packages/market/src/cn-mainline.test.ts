// SPDX-License-Identifier: AGPL-3.0-only
// 主线排行和 TSP 原实现对得上（#2688）。cn-mainline.vectors.json 是用 TSP backend/app/services/market_mainline.py@51f0929（MIT）
// 的 polars 打分片段跑出来的：一只票当天的题材当作它的概念映射，同分按题材名定先后（TSP 同分的先后取决于聚合顺序）。
// 排行（top1 天数、日均分、连榜）是我们的口径，金样例里另用 Python 独立算了一遍。
// 覆盖：梯队断层、一票多题材、门槛以下被剔、ST 与 *ST 剔除、四项并列的平均名次、同分按题材名、缺日、有数据但没题材够门槛、前 30 名截断。
import { describe, expect, it } from 'vite-plus/test'
import {
  cnMainlineRows,
  mainlineDay,
  mainlineRanking,
  mainlineStocks,
  parseMainlineMembers,
  type MainlineStock,
} from './cn-mainline'
import vectors from './cn-mainline.vectors.json'

type VectorDay = {
  date: string
  stocks: MainlineStock[] | null
  missing?: string
  expected:
    | {
        theme: string
        limitUpCount: number
        tier2Plus: number
        maxBoards: number
        boardsSum: number
        rungs: number
        leaderSymbol: string
        score: number
        rank: number
      }[]
    | null
}
const days = vectors.days as VectorDay[]

describe('主线分（金样例：TSP market_mainline.py@51f0929）', () => {
  it.each(days.filter((day) => day.stocks !== null))('$date 逐项对得上', ({ stocks, expected }) => {
    const actual = mainlineDay(stocks!)
    expect(actual.map((row) => row.theme)).toEqual(expected!.map((row) => row.theme))
    actual.forEach((row, i) => {
      const want = expected![i]!
      expect(row.score).toBeCloseTo(want.score, 9)
      expect({
        limitUpCount: row.limitUpCount,
        tier2Plus: row.tier2Plus,
        maxBoards: row.maxBoards,
        boardsSum: row.boardsSum,
        rungs: row.rungs,
        leaderSymbol: row.leaderSymbol,
        rank: row.rank,
      }).toEqual({
        limitUpCount: want.limitUpCount,
        tier2Plus: want.tier2Plus,
        maxBoards: want.maxBoards,
        boardsSum: want.boardsSum,
        rungs: want.rungs,
        leaderSymbol: want.leaderSymbol,
        rank: want.rank,
      })
    })
  })

  it('金样例真覆盖到了要测的情形', () => {
    const first = days[0]!.expected!
    // 断层：A 是 1、1、2、3、5 板，档位是 2、3、5 三档，不补 4。
    expect(first.find((row) => row.theme === 'A')?.rungs).toBe(3)
    // 门槛以下（C 两家）与 ST 剔完不够三家（E）不在榜；D 剔掉 *ST 还剩三家，最高板不算 *ST 的 4 板。
    expect(first.map((row) => row.theme)).not.toContain('C')
    expect(first.map((row) => row.theme)).not.toContain('E')
    expect(first.find((row) => row.theme === 'D')?.maxBoards).toBe(2)
    // 一票多题材：000005 是 A 与 B 两个题材的龙头。
    expect(first.filter((row) => row.leaderSymbol === '000005.XSHE').map((row) => row.theme)).toEqual(['A', 'B'])
    // 同分按题材名：第三天 G 与 H 四项全同。
    const third = days[2]!.expected!
    const g = third.find((row) => row.theme === 'G')!
    const h = third.find((row) => row.theme === 'H')!
    expect(g.score).toBe(h.score)
    expect(g.rank).toBeLessThan(h.rank)
    // 缺日、够不上门槛的日子、截到 30 名。
    expect(days[1]!.stocks).toBeNull()
    expect(days[3]!.expected).toEqual([])
    expect(days[4]!.expected).toHaveLength(30)
  })
})

describe('主线排行（窗口汇总）', () => {
  const rows = cnMainlineRows(days.map((day) => ({ date: day.date, stocks: day.stocks, missing: day.missing })))

  it('跟金样例的排行一致', () => {
    const { rows: ranking } = mainlineRanking(rows)
    const want = vectors.ranking as {
      theme: string
      top1Days: number
      avgScore: number
      daysOnList: number
      streakDays: number | null
      maxBoards: number
      todayCount: number | null
      score: number | null
      ranks: (number | null)[]
    }[]
    expect(ranking.map((row) => row.theme)).toEqual(want.map((row) => row.theme))
    ranking.forEach((row, i) => {
      const expected = want[i]!
      expect(row.avgScore).toBeCloseTo(expected.avgScore, 6)
      expect([
        row.top1Days,
        row.daysOnList,
        row.streakDays,
        row.maxBoards,
        row.todayCount,
        row.score,
        row.ranks,
      ]).toEqual([
        expected.top1Days,
        expected.daysOnList,
        expected.streakDays,
        expected.maxBoards,
        expected.todayCount,
        expected.score,
        expected.ranks,
      ])
    })
  })

  it('缺日是 null、有数据没在榜是 0；连榜遇到缺日断开', () => {
    const { days: status, rows: ranking } = mainlineRanking(rows)
    expect(status.map((day) => day.covered)).toEqual([true, false, true, true, true, true])
    expect(status[1]!.missing).toBe('装机前没有存档')
    const a = ranking.find((row) => row.theme === 'A')!
    expect(a.scores[1]).toBeNull()
    expect(a.scores[3]).toBe(0)
    expect(a.streakDays).toBe(1)
  })

  it('有数据但板数是估的日子：covered 为真，说明进 note、不进 missing', () => {
    const estimated = cnMainlineRows([
      { date: '2026-11-02', stocks: days[0]!.stocks, note: '没有这一天的涨停池，板数按涨停原因里的「N天M板」估' },
      { date: '2026-11-03', stocks: null, missing: '装机前没有存档' },
    ])
    const { days: status } = mainlineRanking(estimated)
    expect(status).toEqual([
      { date: '2026-11-02', covered: true, missing: null, note: '没有这一天的涨停池，板数按涨停原因里的「N天M板」估' },
      { date: '2026-11-03', covered: false, missing: '装机前没有存档', note: null },
    ])
  })

  it('往日回放只用那天及以前的行（PIT）', () => {
    const { days: status, rows: ranking } = mainlineRanking(rows, '2026-11-04')
    expect(status.map((day) => day.date)).toEqual(['2026-11-02', '2026-11-03', '2026-11-04'])
    const a = ranking.find((row) => row.theme === 'A')!
    expect(a.top1Days).toBe(2)
    expect(a.scores).toHaveLength(3)
    expect(ranking.some((row) => row.theme.startsWith('题材'))).toBe(false)
  })

  it('最后一天没数据时连榜判不了（null），不当 0', () => {
    const { rows: ranking } = mainlineRanking(rows, '2026-11-03')
    expect(ranking.every((row) => row.streakDays === null && row.todayCount === null)).toBe(true)
  })
})

describe('输入与成员', () => {
  it('板数取涨停池的连板数，涨停池没有这只时退回「N天M板」；题材按「+」拆', () => {
    const stocks = mainlineStocks(
      [
        { symbol: '1.XSHE', name: '甲', reasons: 'A+B+A', streakLabel: '首板' },
        { symbol: '2.XSHE', name: '乙', reasons: 'A', streakLabel: '5天3板' },
      ],
      [{ symbol: '1.XSHE', streak: 4, amount: 9 }],
    )
    expect(stocks).toEqual([
      { symbol: '1.XSHE', name: '甲', streak: 4, themes: ['A', 'B'], amount: 9 },
      { symbol: '2.XSHE', name: '乙', streak: 3, themes: ['A'], amount: null },
    ])
  })

  it('成员 JSON 写坏了是空数组', () => {
    const [row] = cnMainlineRows([{ date: '2026-11-02', stocks: days[0]!.stocks }])
    expect(parseMainlineMembers(row!.members).map((member) => member.symbol)).toEqual([
      '000005.XSHE',
      '000004.XSHE',
      '000003.XSHE',
      '000002.XSHE',
      '000001.XSHE',
    ])
    expect(parseMainlineMembers('{oops')).toEqual([])
  })
})

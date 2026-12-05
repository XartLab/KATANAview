// SPDX-License-Identifier: AGPL-3.0-only
// 竞价榜的层级、筛选、置顶与家数（#2666）：步骤经真的 Vega 数据流跑（run-transform.ts），表达式白名单也一起查（checkSteps）。
import { describe, expect, it } from 'vite-plus/test'
import { auctionCountSteps, auctionDerivedSteps, auctionFilterSteps } from './auction-steps'
import { checkSteps } from './transform-steps'
import { runTransform } from './vega/run-transform'

// 百分比列已是小数（query 换过）。
const rows = [
  { symbol: 'A', board: 'main', prevStreak: 0, limit: 'up', changePercent: 0.1, amount: 5e8 },
  { symbol: 'B', board: 'chinext', prevStreak: 1, limit: 'none', changePercent: 0.042, amount: 3e8 },
  { symbol: 'C', board: 'star', prevStreak: 2, limit: 'none', changePercent: -0.02, amount: 2e8 },
  { symbol: 'D', board: 'main', prevStreak: 3, limit: 'down', changePercent: -0.1, amount: 1e8 },
  { symbol: 'E', board: 'bse', prevStreak: 6, limit: 'none', changePercent: 0.0, amount: 4e7 },
  { symbol: 'F', board: 'main', prevStreak: null, limit: null, changePercent: 0.031, amount: null },
]

const derive = (watchlist: string[] = [], pin: string[] = []) =>
  runTransform(rows, auctionDerivedSteps(), { watchlist, pin })

const pick = async (filters: { tiers?: string[]; tape?: string[]; boards?: string[] }) =>
  (
    await runTransform((await derive()).rows, auctionFilterSteps(), {
      tiers: filters.tiers ?? [],
      tape: filters.tape ?? [],
      boards: filters.boards ?? [],
    })
  ).rows.map((row) => row.symbol)

describe('竞价榜的步骤', () => {
  it('过得了步骤与表达式的白名单', () => {
    for (const steps of [auctionDerivedSteps(), auctionFilterSteps(), auctionCountSteps()])
      expect(checkSteps(steps, '/steps')).toEqual([])
  })

  it('层级按昨日连板：0 首板、1 一进二、2 二进三、3 三进四、4 及以上合成一档；昨日涨停池取不到是 null', async () => {
    const tiers = (await derive()).rows.map((row) => [row.symbol, row.tier])
    expect(tiers).toEqual([
      ['A', 'first'],
      ['B', 'p1'],
      ['C', 'p2'],
      ['D', 'p3'],
      ['E', 'p4'],
      ['F', null],
    ])
    // 边界：恰好 4 板进「四进五+」，3 板还是三进四。
    const edge = await runTransform(
      [4, 3].map((prevStreak) => ({ symbol: String(prevStreak), prevStreak, limit: 'none' })),
      auctionDerivedSteps(),
      { watchlist: [], pin: [] },
    )
    expect(edge.rows.map((row) => row.tier)).toEqual(['p4', 'p3'])
  })

  it('竞价涨停、跌停画成涨停状态的标，没到的留空串，判不了是 null', async () => {
    expect((await derive()).rows.map((row) => row.limitTag)).toEqual(['auctionLimit', '', '', 'limitDown', '', null])
  })

  it('层级标：首板留空串（表里留白），昨日涨停池取不到是 null', async () => {
    expect((await derive()).rows.map((row) => row.tierTag)).toEqual(['', 'p1', 'p2', 'p3', 'p4', null])
  })

  it('层级组内取并集，「昨日涨停」是 1 板及以上；null 层级选什么都筛不到', async () => {
    expect(await pick({})).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(await pick({ tiers: ['p1', 'p3'] })).toEqual(['B', 'D'])
    expect(await pick({ tiers: ['prev'] })).toEqual(['B', 'C', 'D', 'E'])
    expect(await pick({ tiers: ['first'] })).toEqual(['A'])
  })

  it('盘面：竞价涨停、红盘、绿盘、>3%、>5%（平盘既不红也不绿）', async () => {
    expect(await pick({ tape: ['limit'] })).toEqual(['A'])
    expect(await pick({ tape: ['red'] })).toEqual(['A', 'B', 'F'])
    expect(await pick({ tape: ['green'] })).toEqual(['C', 'D'])
    expect(await pick({ tape: ['gt3'] })).toEqual(['A', 'B', 'F'])
    expect(await pick({ tape: ['gt5'] })).toEqual(['A'])
  })

  it('板块组内并集；三组之间交集', async () => {
    expect(await pick({ boards: ['chinext', 'star'] })).toEqual(['B', 'C'])
    expect(await pick({ tiers: ['prev'], tape: ['red'], boards: ['chinext', 'main'] })).toEqual(['B'])
  })

  it('自选置顶：开着时自选里的票有星标、排序键高过任何金额；关着不标、照金额', async () => {
    const on = (await derive(['D', 'F'], ['on'])).rows
    const byOrder = [...on].sort((a, b) => Number(b.order) - Number(a.order)).map((row) => row.symbol)
    expect(byOrder).toEqual(['D', 'F', 'A', 'B', 'C', 'E'])
    expect(on.filter((row) => row.watch === '★').map((row) => row.symbol)).toEqual(['D', 'F'])
    const off = (await derive(['D', 'F'], [])).rows
    expect(off.every((row) => row.watch === '')).toBe(true)
    expect([...off].sort((a, b) => Number(b.order) - Number(a.order)).map((row) => row.symbol)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
    ])
  })

  it('药丸上的家数按不筛的全部行数', async () => {
    const counted = await runTransform((await derive(['B'], [])).rows, auctionCountSteps())
    expect(counted.rows[0]).toMatchObject({
      prev: 4,
      first: 1,
      p1: 1,
      p2: 1,
      p3: 1,
      p4: 1,
      limit: 1,
      red: 3,
      green: 2,
      gt3: 3,
      gt5: 1,
      main: 3,
      chinext: 1,
      star: 1,
      bse: 1,
      on: 1,
    })
  })
})

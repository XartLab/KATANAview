// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnPremarket } from '@katanaview/market/sim'
import { auctionRecapRows } from '@katanaview/market/cn-auction'
import { filterItems, fractionRows, itemsOf, pillCounts, recapOf, sortItems, type AuctionItem } from './auction-model'

// 「竞价」件的界面整形（#2666）：药丸的家数、组内并集组间交集、置顶、竞价对照跟服务给 Agent 的 cn.auctionRecap 是同一份数。
// 行取模拟源的竞价榜（跑真实源的同一份算法），2026-12-18 那天、12-22 晚上看（收益与次日都有）。

const at = { now: () => Date.parse('2026-12-22T20:00:00+08:00') }
const raw = (await querySimCnPremarket(at, 'cn.auction', { date: '2026-12-18' })).rows
const items = itemsOf(fractionRows(raw), new Set(['605985.XSHG', '920998.BJSE']))
const symbols = (list: readonly AuctionItem[]) => list.map((item) => item.symbol)

describe('竞价件的整形', () => {
  it('百分数换成小数、走势按小数、题材拆开、层级与自选标上', () => {
    const robot = items.find((item) => item.symbol === '605989.XSHG')!
    expect(robot.change).toBeCloseTo(Number(raw.find((row) => row.symbol === '605989.XSHG')!.changePercent) / 100, 10)
    expect(robot.themes.length).toBeGreaterThan(0)
    expect(robot.tier).toBe('2to3')
    expect(robot.trail).toHaveLength(11)
    expect(robot.trail[6]).toBeNull()
    expect(
      items
        .filter((item) => item.mine)
        .map((item) => item.symbol)
        .sort(),
    ).toEqual(['605985.XSHG', '920998.BJSE'])
  })

  it('药丸的家数数整张表；组内并集、组间交集', () => {
    const counts = pillCounts(items)
    expect(counts.limitUp).toBe(items.filter((item) => item.limit === 'up').length)
    expect(counts.limitUp).toBeGreaterThanOrEqual(2)
    expect(counts.bse).toBe(items.filter((item) => item.board === 'bse').length)
    const union = filterItems(items, { tiers: ['1to2', '2to3'], sides: [], boards: [] })
    expect(union.length).toBe(counts['1to2']! + counts['2to3']!)
    const both = filterItems(items, { tiers: ['prevLimit'], sides: ['gt5'], boards: [] })
    expect(both.every((item) => item.prevStreak! >= 1 && item.change! >= 0.05)).toBe(true)
    expect(both.length).toBeLessThan(counts.prevLimit!)
    expect(filterItems(items, { tiers: [], sides: [], boards: [] })).toHaveLength(items.length)
  })

  it('排序：自选置顶时自选在最上面，里面照同一个次序；没有数的排最后', () => {
    const pinned = sortItems(items, { id: 'amount', desc: true }, true)
    expect(symbols(pinned.slice(0, 2)).sort()).toEqual(['605985.XSHG', '920998.BJSE'])
    expect(pinned[0]!.amount!).toBeGreaterThan(pinned[1]!.amount!)
    const plain = sortItems(items, { id: 'late', desc: true }, false)
    expect(plain.at(-1)!.late).toBeNull()
    expect(plain[0]!.late).toBe(Math.max(...items.map((item) => item.late ?? -1)))
  })

  it('竞价对照跟服务给 Agent 的 cn.auctionRecap 同一份数', async () => {
    const { vane, all } = recapOf(items)
    const [served, reference] = auctionRecapRows(raw)
    expect(vane).toMatchObject({ count: served!.count, hits: served!.hits, hitRate: served!.hitRate })
    expect(vane.avgFromOpen).toBe(served!.avgFromOpen)
    expect(vane.best?.symbol).toBe(served!.best)
    expect(all.avgFromOpen).toBe(reference!.avgFromOpen)
  })
})

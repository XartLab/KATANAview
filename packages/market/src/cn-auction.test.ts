// SPDX-License-Identifier: AGPL-3.0-only
// 竞价算法的金样例（#2666）：cn-auction.vectors.json 由 packages/market/scripts/cn_auction_reference.py（照 TSP 口径另写的 Python 参考实现，
// 百分数用分数精确算、涨跌停价按交易所写法用十进制算）读 cn-auction-scenario.json 跑出；这里把同一份场景喂给 TS 实现，逐条对上（toEqual，不放容差）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_auction_reference.py`，再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import {
  AUCTION_FIRST,
  AUCTION_LAST,
  auctionDay,
  auctionPhase,
  auctionRecap,
  auctionRecapRows,
  auctionRows,
  auctionTier,
  auctionVane,
  liveReturns,
  pastReturns,
  type AuctionSnapshot,
  type DayLookup,
} from './cn-auction'
import type { DatasetRow } from './wire/dataset'
import vectors from './cn-auction.vectors.json'

type Cell = [number, number, number] | null
type Look = { stored: boolean; bar: number[] | null }
type Stock = {
  symbol: string
  name: string
  board: string
  limit: [number, number, number | null]
  trail: Cell[]
  prevStreak: number
  theme: string | null
  day?: Look
  next?: Look | 'pending'
  live?: [number | null, number | null]
}
type Scenario = { id: string; missingMinutes: number[]; through?: number; prevStreaks: boolean; stocks: Stock[] }

const scenarios = vectors.scenario.scenarios as unknown as Scenario[]

const lookup = (look: Look): DayLookup => ({
  stored: look.stored,
  bar: look.bar ? { open: look.bar[0]!, close: look.bar[1]!, prev: look.bar[2]! } : null,
})

/** 场景 → 快照：每分钟一份（整份缺的、过了 through 的不给），只放那一分钟有数的票。 */
function snapshotsOf(scenario: Scenario): AuctionSnapshot[] {
  const through = scenario.through ?? AUCTION_LAST
  const out: AuctionSnapshot[] = []
  for (let minute = AUCTION_FIRST; minute <= through; minute++) {
    if (scenario.missingMinutes.includes(minute)) continue
    const rows: DatasetRow[] = scenario.stocks.flatMap((stock) => {
      const cell = stock.trail[minute - AUCTION_FIRST]
      return cell
        ? [
            {
              symbol: stock.symbol,
              name: stock.name,
              board: stock.board,
              last: cell[0],
              changePercent: cell[1],
              amount: cell[2],
              volume: null,
            },
          ]
        : []
    })
    out.push({ minute, rows })
  }
  return out
}

function rowsOf(scenario: Scenario): DatasetRow[] {
  const bySymbol = new Map(scenario.stocks.map((stock) => [stock.symbol, stock]))
  return auctionRows({
    snapshots: snapshotsOf(scenario),
    prevStreaks: scenario.prevStreaks
      ? new Map(scenario.stocks.map((stock) => [stock.symbol, stock.prevStreak]))
      : null,
    themes: new Map(
      scenario.stocks.flatMap((stock): [string, string][] => (stock.theme ? [[stock.symbol, stock.theme]] : [])),
    ),
    limitOf: (symbol) => {
      const [percent, tick, prevClose] = bySymbol.get(symbol)!.limit
      return { percent, tick, prevClose }
    },
    returnsOf: (symbol, price) => {
      const stock = bySymbol.get(symbol)!
      if (stock.live) return liveReturns(stock.live[0], stock.live[1], price)
      return pastReturns(lookup(stock.day!), stock.next === 'pending' ? 'pending' : lookup(stock.next!))
    },
  })
}

/** TS 的行里走势是 JSON 文字、多一列 volume（场景不给）；比之前换成参考实现的写法。 */
const comparable = (row: DatasetRow) => {
  const { volume: _volume, trail, trailAmount, ...rest } = row
  return { ...rest, trail: JSON.parse(String(trail)), trailAmount: JSON.parse(String(trailAmount)) }
}

describe('竞价的金样例（Python 参考实现跑出）', () => {
  for (const [index, scenario] of scenarios.entries()) {
    const expected = vectors.cases[index]!
    const rows = rowsOf(scenario)
    it(`${scenario.id}：竞价榜每一行对上（涨跌停、09:20 后新增、走势缺分钟、收益与缺数原因）`, () => {
      expect(rows.map(comparable)).toEqual(expected.rows)
    })
    it(`${scenario.id}：风向标名单与条数上限`, () => {
      expect(auctionVane(rows).map((row) => row.symbol)).toEqual(expected.vane)
      for (const [top, symbols] of Object.entries(expected.vaneTop))
        expect(auctionVane(rows, 3, Number(top)).map((row) => row.symbol)).toEqual(symbols)
    })
    it(`${scenario.id}：竞价对照的汇总（命中率、均值、最好最差、名单）`, () => {
      expect(auctionRecap(auctionVane(rows))).toEqual(expected.recap.vane)
      expect(auctionRecap(rows)).toEqual(expected.recap.all)
    })
  }

  it('层级', () => {
    for (const { prevStreak, tier } of vectors.tiers) expect(auctionTier(prevStreak)).toBe(tier)
  })

  it('取哪一天：非交易日回退、竞价前、竞价中、日子没到', () => {
    const trading = new Set(vectors.scenario.tradingDays)
    for (const { requested, now, expect: want } of vectors.days)
      expect(
        auctionDay(requested, Date.parse(now), (date) => trading.has(date)),
        `${requested} @ ${now}`,
      ).toEqual(want)
  })

  it('这一天的竞价走到哪一步', () => {
    for (const { date, now, expect: want } of vectors.phases)
      expect(auctionPhase(date, Date.parse(now)), now).toBe(want)
  })
})

describe('竞价对照这张表', () => {
  const settled = rowsOf(scenarios[0]!)
  it('两组：风向标带名单，参照组不带', () => {
    const [vane, all] = auctionRecapRows(settled)
    expect(vane).toMatchObject({ group: 'vane', count: 10, buyable: 6, hits: 2, hitRate: 33.33, best: '600001.XSHG' })
    expect(JSON.parse(String(vane!.members))).toEqual(vectors.cases[0]!.vane)
    expect(all).toMatchObject({ group: 'all', count: 14, members: null })
  })

  it('空名单：只数是 0，比例与均值是 null（不写 0）', () => {
    const [vane] = auctionRecapRows(rowsOf(scenarios[2]!))
    expect(vane).toMatchObject({ count: 0, hitRate: null, avgFromOpen: null, best: null, members: '[]' })
  })
})

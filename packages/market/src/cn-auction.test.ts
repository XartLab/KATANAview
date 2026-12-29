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
  auctionSnapshotState,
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

describe('09:25 撮合之前上游的成交额一直是 0（#3182）', () => {
  const at = (hour: number, minute: number) => hour * 60 + minute
  const snapshot = (minute: number, amount: number, matched: number | null = null): AuctionSnapshot => ({
    minute,
    rows: [{ symbol: '600001.XSHG', name: 'A', board: 'main', last: 11, changePercent: 10, amount, matched }],
  })
  const rows = (snapshots: AuctionSnapshot[]) =>
    auctionRows({
      snapshots,
      prevStreaks: null,
      themes: null,
      limitOf: () => null,
      returnsOf: () => ({ fromOpen: 1, dayChange: 1, nextChange: null, dayNote: null, nextNote: 'pending' }),
    })

  it('撮合前成交额全为零，按 09:20 后增加的匹配股数乘竞价价算元', () => {
    const base = snapshot(at(9, 20), 0, 1000)
    const live = snapshot(at(9, 24), 0, 1200)
    expect(rows([base, live])[0]!.lateAmount).toBe(2200)
    const [final] = rows([base, live, snapshot(at(9, 25), 16500, 1500)])
    expect(final).toMatchObject({ amount: 16500, lateAmount: 5500 })
  })

  it('旧存档没有匹配股数，新增金额留空，走势里撮合前的 0 是空格', () => {
    const [row] = rows([snapshot(at(9, 15), 0), snapshot(at(9, 20), 0), snapshot(at(9, 25), 5e7)])
    expect(row!.lateAmount).toBeNull()
    expect(JSON.parse(String(row!.trailAmount))).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      5e7,
    ])
  })

  it('最后一份还在 09:25 之前（金额 0）：风向标是空的，不给命中率', () => {
    const early = rows([snapshot(at(9, 15), 0), snapshot(at(9, 24), 0)])
    expect(auctionVane(early)).toEqual([])
    const [vane, all] = auctionRecapRows(early)
    expect(vane).toMatchObject({ count: 0, hitRate: null })
    expect(all).toMatchObject({ count: 0, hitRate: null })
  })
})

it('快照时刻与成色：09:20 前委托可撤、09:25 前没结束、过了时段还停在那里是没存到结果', () => {
  const beijing = (clock: string) => Date.parse(`2026-09-30T${clock}+08:00`)
  const now = beijing('09:24:00')
  expect(auctionSnapshotState(beijing('09:18:30'), now, false)).toEqual({ clock: '09:18', state: 'cancellable' })
  expect(auctionSnapshotState(beijing('09:23:30'), now, false)).toEqual({ clock: '09:23', state: 'matching' })
  expect(auctionSnapshotState(beijing('09:24:30'), beijing('20:00:00'), false)).toEqual({
    clock: '09:24',
    state: 'missed',
  })
  expect(auctionSnapshotState(beijing('09:25:30'), now, true)).toEqual({ clock: '09:25', state: 'final' })
  // 到了 09:25 全市场成交额还是 0：撮合结果没到，不算终稿；09:30 起没人再取，算没存到。
  expect(auctionSnapshotState(beijing('09:25:30'), beijing('09:26:00'), false).state).toBe('pending')
  expect(auctionSnapshotState(beijing('09:29:30'), beijing('09:30:00'), false).state).toBe('missed')
})

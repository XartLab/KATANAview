// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tradeBars } from '../packages/chart/src/data/trade-bars.ts'
import { decodeRecordedBars, encodeRecordedBars } from '../packages/market/src/wire/recorded-bars.ts'
import { decodeIndex } from '../packages/service/src/warehouse/dbn.ts'
import { decodeTradeFrame, encodeTradeFrame, type TradeRow } from '../packages/service/src/warehouse/trade-frames.ts'
import {
  addToProfile,
  mergeProfile,
  profileRows,
  tallyTimeBars,
  type Profile,
} from '../packages/service/src/warehouse/trade-tally.ts'

// 本机服务与图表各有一份「成交 → 足迹柱」（服务不能依赖图表包，见 trade-tally.ts 开头）：拿同一批成交两边各算一遍，逐项对数。
// 放在 scripts/ 是因为它同时引两个包，依赖规则不许它们互引。

const TICK = 0.1
/** 跨过一个 UTC 0 点，好让「每天开头断开」也走到。 */
const START = Date.UTC(2026, 11, 20, 22)

/** 一串看着随机、每次一样的成交。 */
function rows(count: number): TradeRow[] {
  let seed = 7
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  let tick = 1_000_000
  let time = START
  return Array.from({ length: count }, (_, i) => {
    tick += Math.floor(next() * 7) - 3
    // 一半的成交跟上一笔同一毫秒：一张主动单吃几档。
    if (next() < 0.5) time += Math.floor(next() * 16_000)
    return {
      id: i + 1,
      count: 1,
      time,
      price: tick * 1e8,
      size: 1 + Math.floor(next() * 50_000),
      side: next() < 0.5 ? 'buy' : 'sell',
    }
  })
}

/** 过一遍落盘的编码再读回来，跟真从仓库里读的一样。 */
function columns(list: TradeRow[]) {
  const bytes = encodeTradeFrame({
    instrument: 'BTCUSDT-PERP.OKX',
    source: 'okx',
    fetchedAt: 0n,
    decimals: 4,
    rows: list,
  })
  return decodeTradeFrame(bytes.subarray(bytes.readUInt32LE(4) + 8), decodeIndex(bytes)!)
}

describe('存着的逐笔建的柱与图表自己建的一样', () => {
  const list = rows(4000)
  const from = list[0].time
  const to = list.at(-1)!.time

  for (const ms of [60_000, 300_000, 3_600_000, 7 * 60_000])
    it(`${ms / 60_000} 分钟：开高低收、价位明细、Delta 极值逐项相等，经线路编码再还原也相等`, () => {
      const chart = tradeBars({ type: 'time', ms }, TICK)
      chart.push(
        list.map((row) => ({
          id: String(row.id),
          time: row.time,
          price: row.price / 1e9,
          amount: row.size / 1e4,
          side: row.side,
        })),
      )
      const tally = tallyTimeBars(ms, TICK, from, to)
      // 分两批、第二批跟第一批重叠：从没见过的那一行起。
      tally.push(columns(list.slice(0, 2500)), 0)
      tally.push(columns(list.slice(2400)), 100)
      const edge = tally.edge()
      const bars = tally.bars()
      const expected = chart.bars
      expect(bars.length).toBe(expected.length)
      expect(edge).toMatchObject({ time: to, ids: list.filter((row) => row.time === to).map((row) => String(row.id)) })
      const { head, bars: wire } = encodeRecordedBars({ from, rest: 'complete', gaps: [], bars, edge }, TICK)
      const back = decodeRecordedBars(head, JSON.parse(JSON.stringify(wire)), TICK).bars
      for (const got of [bars, back])
        got.forEach((bar, i) => {
          const want = expected[i]
          expect(bar.time).toBe(want.time)
          expect([bar.open, bar.high, bar.low, bar.close, bar.lastTime]).toEqual([
            want.open,
            want.high,
            want.low,
            want.close,
            want.lastTime,
          ])
          expect(bar.volume).toBeCloseTo(want.volume, 8)
          expect(bar.maxDelta).toBeCloseTo(want.maxDelta!, 8)
          expect(bar.minDelta).toBeCloseTo(want.minDelta!, 8)
          expect(bar.priceVolumes!.length).toBe(want.priceVolumes!.length)
          bar.priceVolumes!.forEach((value, at) => expect(value).toBeCloseTo(want.priceVolumes![at], 8))
          expect(bar.orderSizes).toEqual(want.orderSizes)
          expect(bar.bigOrders).toEqual(want.bigOrders)
        })
      // 旧版服务的柱没有单笔大小那几列：还原出来也没有，不是零笔。
      const old = decodeRecordedBars(
        head,
        wire.map(({ t, p, d, l, tick, n, b, s }) => ({ t, p, d, l, tick, n, b, s })),
        TICK,
      )
      expect(old.bars.some((bar) => bar.orderSizes || bar.bigOrders)).toBe(false)
    })

  it('存档的柱接着实时成交建：接在一张主动单中间也跟一次建全的一样', () => {
    const rule = { type: 'time', ms: 300_000 } as const
    const trades = list.map((row) => ({
      id: String(row.id),
      time: row.time,
      price: row.price / 1e9,
      amount: row.size / 1e4,
      side: row.side,
    }))
    const whole = tradeBars(rule, TICK)
    whole.push(trades)
    for (let cut = 2000; cut < 2020; cut++) {
      const tally = tallyTimeBars(rule.ms, TICK, from, to)
      tally.push(columns(list.slice(0, cut)), 0)
      const { head, bars } = encodeRecordedBars(
        { from, rest: 'complete', gaps: [], bars: tally.bars(), edge: tally.edge() },
        TICK,
      )
      const back = decodeRecordedBars(JSON.parse(JSON.stringify(head)), bars, TICK)
      const live = tradeBars(rule, TICK)
      live.resume(back.bars, back.edge.order)
      live.push(trades.slice(cut))
      expect(live.bars.map((bar) => bar.orderSizes)).toEqual(whole.bars.map((bar) => bar.orderSizes))
      expect(live.bars.map((bar) => bar.bigOrders)).toEqual(whole.bars.map((bar) => bar.bigOrders))
    }
  })

  it('按价位的成交：分两段加再合，跟一次加的一样；并桶后总量不变', () => {
    const whole: Profile = new Map()
    addToProfile(whole, columns(list), 0, from, to)
    const left: Profile = new Map()
    const right: Profile = new Map()
    const middle = list[2000].time
    addToProfile(left, columns(list), 0, from, middle)
    addToProfile(right, columns(list), 0, middle + 1, to)
    mergeProfile(left, right)
    expect(profileRows(left, 0)).toEqual(profileRows(whole, 0))
    const total = list.reduce((sum, row) => sum + row.size, 0) / 1e4
    for (const group of [0, 0.1, 10]) {
      const grouped = profileRows(whole, group)
      expect(grouped.reduce((sum, row) => sum + row.volume, 0)).toBeCloseTo(total, 6)
      expect(grouped.reduce((sum, row) => sum + row.trades, 0)).toBe(list.length)
      if (group === 10) for (const row of grouped) expect(row.price % 10).toBeCloseTo(0, 6)
    }
  })
})

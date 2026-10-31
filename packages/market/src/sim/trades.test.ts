// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, Trade } from '@katanaview/chart/datafeed'
import { simDepth } from './depth'
import { quoteAt } from './levels'
import { SIM_EPOCH, type SimInstrument } from './minute'
import { SIM_INSTRUMENTS, simBars } from './sim-market'
import { simTrades } from './trades'

const NOW = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const MIN = 60_000
const [SIM1, SIM2, SIM3, SIM4] = SIM_INSTRUMENTS

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/** 一段成交合成一根 K 线。 */
function aggregate(trades: readonly Trade[]): Omit<Bar, 'time'> {
  return {
    open: trades[0].price,
    high: Math.max(...trades.map((trade) => trade.price)),
    low: Math.min(...trades.map((trade) => trade.price)),
    close: trades[trades.length - 1].price,
    volume: trades.reduce((sum, trade) => sum + trade.amount, 0),
    buyVolume: trades.reduce((sum, trade) => sum + (trade.side === 'buy' ? trade.amount : 0), 0),
  }
}

function expectMatches(bar: Bar, trades: readonly Trade[]) {
  const merged = aggregate(trades)
  expect([merged.open, merged.high, merged.low, merged.close]).toEqual([bar.open, bar.high, bar.low, bar.close])
  expect(near(merged.volume, bar.volume)).toBe(true)
  expect(near(merged.buyVolume!, bar.buyVolume!)).toBe(true)
}

const bySecond = (trades: readonly Trade[]) => {
  const groups = new Map<number, Trade[]>()
  for (const trade of trades) {
    const second = Math.floor(trade.time / 1000) * 1000
    groups.set(second, [...(groups.get(second) ?? []), trade])
  }
  return groups
}

describe('模拟逐笔', () => {
  it('每一秒的成交合起来就是这一秒的 1 秒 K 线：开高低收一致，量与主动买量一致', () => {
    for (const instrument of [SIM1, SIM4]) {
      const end = NOW - 30 * MIN
      const bars = simBars(instrument, 'S1', { end, limit: 600, now: NOW })
      const groups = bySecond(
        simTrades(instrument, { start: bars[0].time, end: bars.at(-1)!.time + 999, limit: Infinity, now: NOW }),
      )
      expect(groups.size).toBe(600)
      for (const bar of bars) expectMatches(bar, groups.get(bar.time)!)
    }
  })

  it('一分钟的成交合起来就是 1 分钟 K 线', () => {
    const minute = simBars(SIM2, 'M1', { end: NOW - 3 * MIN, limit: 1, now: NOW })[0]
    expectMatches(
      minute,
      simTrades(SIM2, { start: minute.time, end: minute.time + MIN - 1, limit: Infinity, now: NOW }),
    )
  })

  it('实时那一根就是到现在为止的成交合起来', () => {
    const second = simBars(SIM1, 'S1', { limit: 1, now: NOW })[0]
    expect(second.time).toBe(Date.UTC(2026, 9, 6, 12, 34, 56))
    expectMatches(second, simTrades(SIM1, { start: second.time, limit: Infinity, now: NOW }))
    const minute = simBars(SIM1, 'M1', { limit: 1, now: NOW })[0]
    expectMatches(minute, simTrades(SIM1, { start: minute.time, limit: Infinity, now: NOW }))
  })

  it('每笔都像样：价位按精度取整、在这一秒的高低之间，量大于 0，方向是买或卖，编号不重复，按时间排好', () => {
    for (const instrument of [SIM1, SIM4]) {
      const trades = simTrades(instrument, { end: NOW - 5 * MIN, limit: 20_000, now: NOW })
      const seconds = new Map(
        simBars(instrument, 'S1', { end: NOW - 5 * MIN, limit: 1000, now: NOW }).map((bar) => [bar.time, bar]),
      )
      const factor = 10 ** instrument.precision
      // 两万笔逐条 expect 太慢：先挑出不合格的，再断言一个都没有。
      const bad = trades.filter((trade, index) => {
        const bar = seconds.get(Math.floor(trade.time / 1000) * 1000)
        return (
          Math.round(trade.price * factor) / factor !== trade.price ||
          !(trade.amount > 0) ||
          (trade.side !== 'buy' && trade.side !== 'sell') ||
          (index > 0 && trade.time < trades[index - 1].time) ||
          (bar !== undefined && (trade.price < bar.low || trade.price > bar.high))
        )
      })
      expect(bad).toEqual([])
      expect(new Set(trades.map((trade) => trade.id)).size).toBe(trades.length)
    }
  })

  it('有大单：SIM1 一小时里有十几笔以上 20 万美元的成交，但只占极少数', () => {
    // 窗口从两小时缩到一小时（逐笔是整段现算的，约 1.2 秒降到 0.6 秒）；下限 20 按比例减半成 10。
    // 时间固定所以数是定值，2026-10-28 实测：一小时 24 笔 / 177214 笔（占比 1.4e-4），两小时 68 笔（2.0e-4）；占比上限 0.001 不动。
    const trades = simTrades(SIM1, { start: NOW - 60 * MIN, limit: Infinity, now: NOW })
    const whales = trades.filter((trade) => trade.price * trade.amount >= 200_000).length
    expect(whales).toBeGreaterThan(10)
    expect(whales / trades.length).toBeLessThan(0.001)
  })

  it('按时间段取：区间、条数、升序；不超过现在，起点之前没有；两次结果一样', () => {
    const start = NOW - 2 * MIN
    const end = NOW - MIN
    const trades = simTrades(SIM2, { start, end, limit: 500, now: NOW })
    expect(trades).toHaveLength(500)
    expect(trades[0].time).toBeGreaterThanOrEqual(start)
    expect(trades.at(-1)!.time).toBeLessThanOrEqual(end)
    // 取的是区间里最近的 500 笔：再往后一毫秒就出了区间。
    const all = simTrades(SIM2, { start, end, limit: Infinity, now: NOW })
    expect(trades).toEqual(all.slice(-500))
    expect(simTrades(SIM2, { start, end, limit: 500, now: NOW })).toEqual(trades)
    // 两段接起来正好是整段，不重不漏。
    const left = simTrades(SIM2, { start, end: start + 29_999, limit: Infinity, now: NOW })
    const right = simTrades(SIM2, { start: start + 30_000, end, limit: Infinity, now: NOW })
    expect([...left, ...right]).toEqual(all)

    expect(simTrades(SIM2, { end: NOW + MIN, limit: 10, now: NOW }).at(-1)!.time).toBeLessThanOrEqual(NOW)
    expect(simTrades(SIM2, { end: SIM_EPOCH - 1, limit: 10, now: NOW })).toEqual([])
    expect(simTrades(SIM2, { end: SIM_EPOCH + 2000, limit: Infinity, now: NOW })[0].time).toBe(SIM_EPOCH)
  })
})

/** 价格换成第几个最小价位。 */
const ticks = (instrument: SimInstrument, price: number) => Math.round(price * 10 ** instrument.precision)

/** 成交价相对成交前买一卖一的位置：打在卖一（买一）上、价差里、扫过卖一（买一），或者不可能的位置。 */
function position(instrument: SimInstrument, trade: Trade): 'touch' | 'inside' | 'through' | 'impossible' {
  const price = ticks(instrument, trade.price)
  const bid = ticks(instrument, trade.before!.bid)
  const ask = ticks(instrument, trade.before!.ask)
  if (trade.side === 'buy')
    return price === ask ? 'touch' : price > ask ? 'through' : price > bid ? 'inside' : 'impossible'
  return price === bid ? 'touch' : price < bid ? 'through' : price < ask ? 'inside' : 'impossible'
}

/** 同一毫秒、同一方向连着的几笔，当作一张主动单。 */
function orders(trades: readonly Trade[]): Trade[][] {
  const out: Trade[][] = []
  for (const trade of trades) {
    const last = out.at(-1)
    if (last && last[0].time === trade.time && last[0].side === trade.side) last.push(trade)
    else out.push([trade])
  }
  return out
}

describe('模拟逐笔的买一卖一', () => {
  // 一小时的 SIM1：跨了几千个秒与几十个分钟的边界。
  const hour = simTrades(SIM1, { start: NOW - 60 * MIN, end: NOW - 1, limit: Infinity, now: NOW })
  const recent = (instrument: SimInstrument) =>
    instrument === SIM1
      ? hour
      : simTrades(instrument, { start: NOW - 20 * MIN, end: NOW - 1, limit: Infinity, now: NOW })

  it('每笔都带成交前后的买一卖一；按时间顺序，后一笔的成交前就是前一笔的成交后，跨秒、跨分钟都接得上', () => {
    for (const instrument of [SIM1, SIM4]) {
      const trades = recent(instrument)
      const bad = trades.filter((trade, k) => {
        if (!trade.before || !trade.after) return true
        if (k === 0) return false
        const previous = trades[k - 1].after!
        return (
          trade.before.bid !== previous.bid ||
          trade.before.ask !== previous.ask ||
          // 同一毫秒里接着的两笔是同一刻，挂单量也一样。
          (trade.time === trades[k - 1].time &&
            (trade.before.bidSize !== previous.bidSize || trade.before.askSize !== previous.askSize))
        )
      })
      expect(bad).toEqual([])
    }
  })

  it('挂单量取自那一刻的订单簿：成交后的买一卖一就是成交那一刻整本的第一档；成交前的是那一刻按上一笔成交后的价', () => {
    const trades = simTrades(SIM1, { start: NOW - 2 * MIN, end: NOW - 1, limit: Infinity, now: NOW })
    for (let k = 1; k < trades.length; k += 1) {
      const trade = trades[k]
      const previous = trades[k - 1].after!
      expect(trade.before).toEqual(quoteAt(SIM1, ticks(SIM1, previous.bid), ticks(SIM1, previous.ask), trade.time))
      if (trades[k + 1]?.time === trade.time) continue
      // 这一毫秒的最后一笔：此刻的盘口就是它成交后的样子。
      const { bids, asks } = simDepth(SIM1, trade.time, 1, 1)
      expect([bids[0], asks[0]]).toEqual([
        { price: trade.after!.bid, amount: trade.after!.bidSize },
        { price: trade.after!.ask, amount: trade.after!.askSize },
      ])
    }
  })

  it('任意时刻订单簿的买一卖一，就是最近一笔成交的成交后买一卖一', () => {
    for (const instrument of [SIM1, SIM4]) {
      for (let step = 0; step < 300; step += 1) {
        const time = NOW - step * 1237.5
        const [last] = simTrades(instrument, { end: time, limit: 1, now: time })
        const { bids, asks } = simDepth(instrument, time, 1, 1)
        expect([bids[0].price, asks[0].price]).toEqual([last.after!.bid, last.after!.ask])
      }
    }
  })

  it('没有不可能的成交：主动买至少高过买一一个价位（打在卖一、价差里或扫过卖一），主动卖反过来；扫过去的只出现在一张单的后几笔', () => {
    for (const instrument of [SIM1, SIM2, SIM3, SIM4]) {
      const trades = recent(instrument)
      expect(trades.filter((trade) => position(instrument, trade) === 'impossible')).toEqual([])
      const through = orders(trades).filter((order) => position(instrument, order[0]) === 'through')
      expect(through).toEqual([])
    }
  })

  it('有变化可看：一小时 SIM1 里价差拉开、价差里成交、扫档、拆单都有，但都是少数', () => {
    const wide =
      hour.filter((trade) => ticks(SIM1, trade.before!.ask) - ticks(SIM1, trade.before!.bid) > 1).length / hour.length
    const inside = hour.filter((trade) => position(SIM1, trade) === 'inside').length / hour.length
    expect(wide).toBeGreaterThan(0.08)
    expect(wide).toBeLessThan(0.25)
    expect(inside).toBeGreaterThan(0.01)
    expect(inside).toBeLessThan(0.08)
    const all = orders(hour)
    const multi = all.filter((order) => order.length > 1)
    // 扫档：第一笔打在卖一（买一）上，之后每笔往外一个价位。
    const sweeps = multi.filter(
      (order) =>
        position(SIM1, order[0]) === 'touch' &&
        order.every(
          (trade, j) =>
            j === 0 || ticks(SIM1, trade.price) - ticks(SIM1, order[j - 1].price) === (trade.side === 'buy' ? 1 : -1),
        ),
    )
    // 拆单：同一价位，量各不相同。
    const splits = multi.filter(
      (order) =>
        order.every((trade) => trade.price === order[0].price) &&
        new Set(order.map((trade) => trade.amount)).size === order.length,
    )
    expect(sweeps.length).toBeGreaterThan(500)
    expect(splits.length).toBeGreaterThan(500)
    expect(multi.length / all.length).toBeLessThan(0.1)
  })
})

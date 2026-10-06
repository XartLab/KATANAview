import { describe, expect, it } from 'vitest'
import type { Bar, Trade } from '@katanaview/chart'
import { SIM_EPOCH } from './minute'
import { SIM_INSTRUMENTS, simBars } from './sim-market'
import { simTrades } from './trades'

const NOW = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const MIN = 60_000
const [SIM1, SIM2, , SIM4] = SIM_INSTRUMENTS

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
      const groups = bySecond(simTrades(instrument, { start: bars[0].time, end: bars.at(-1)!.time + 999, limit: Infinity, now: NOW }))
      expect(groups.size).toBe(600)
      for (const bar of bars) expectMatches(bar, groups.get(bar.time)!)
    }
  })

  it('一分钟的成交合起来就是 1 分钟 K 线', () => {
    const minute = simBars(SIM2, 'M1', { end: NOW - 3 * MIN, limit: 1, now: NOW })[0]
    expectMatches(minute, simTrades(SIM2, { start: minute.time, end: minute.time + MIN - 1, limit: Infinity, now: NOW }))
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
      const seconds = new Map(simBars(instrument, 'S1', { end: NOW - 5 * MIN, limit: 1000, now: NOW }).map((bar) => [bar.time, bar]))
      const factor = 10 ** instrument.precision
      // 两万笔逐条 expect 太慢：先挑出不合格的，再断言一个都没有。
      const bad = trades.filter((trade, index) => {
        const bar = seconds.get(Math.floor(trade.time / 1000) * 1000)
        return Math.round(trade.price * factor) / factor !== trade.price
          || !(trade.amount > 0)
          || (trade.side !== 'buy' && trade.side !== 'sell')
          || (index > 0 && trade.time < trades[index - 1].time)
          || (bar !== undefined && (trade.price < bar.low || trade.price > bar.high))
      })
      expect(bad).toEqual([])
      expect(new Set(trades.map((trade) => trade.id)).size).toBe(trades.length)
    }
  })

  it('有大单：SIM1 两小时里有几十笔 20 万美元以上的成交，但只占极少数', () => {
    const trades = simTrades(SIM1, { start: NOW - 120 * MIN, limit: Infinity, now: NOW })
    const whales = trades.filter((trade) => trade.price * trade.amount >= 200_000).length
    expect(whales).toBeGreaterThan(20)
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

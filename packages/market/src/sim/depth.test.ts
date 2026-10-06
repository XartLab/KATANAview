import { describe, expect, it } from 'vitest'
import { SIM_EPOCH } from './minute'
import { simDepth } from './depth'
import { SIM_INSTRUMENTS } from './sim-market'
import { simTrades } from './trades'

const NOW = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const [SIM1, , , SIM4] = SIM_INSTRUMENTS

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

describe('模拟盘口', () => {
  it('整本像样：买盘从高到低、卖盘从低到高，买价都低于卖价；价位不重复、按精度取整；量都大于 0', () => {
    for (const instrument of [SIM1, SIM4]) {
      const factor = 10 ** instrument.precision
      const { bids, asks } = simDepth(instrument, NOW)
      expect(bids.length).toBeGreaterThan(100)
      expect(asks.length).toBeGreaterThan(100)
      for (const side of [bids, asks]) {
        for (const level of side) {
          expect(level.amount).toBeGreaterThan(0)
          expect(Math.round(level.price * factor) / factor).toBe(level.price)
        }
      }
      for (let i = 1; i < bids.length; i += 1) expect(bids[i].price).toBeLessThan(bids[i - 1].price)
      for (let i = 1; i < asks.length; i += 1) expect(asks[i].price).toBeGreaterThan(asks[i - 1].price)
      expect(bids[0].price).toBeLessThan(asks[0].price)
    }
  })

  it('最优买卖价跟着最近一笔成交：主动买的成交价是卖一，主动卖的成交价是买一；最近 10 档一档不缺', () => {
    const tick = 10 ** -SIM1.precision
    for (let step = 0; step < 200; step += 1) {
      const time = NOW - step * 137
      const [last] = simTrades(SIM1, { end: time, limit: 1, now: time })
      const { bids, asks } = simDepth(SIM1, time)
      if (last.side === 'buy') {
        expect(asks[0].price).toBe(last.price)
        expect(bids[0].price).toBeCloseTo(last.price - tick, SIM1.precision)
      } else {
        expect(bids[0].price).toBe(last.price)
        expect(asks[0].price).toBeCloseTo(last.price + tick, SIM1.precision)
      }
      for (let i = 1; i < 10; i += 1) {
        expect(bids[i - 1].price - bids[i].price).toBeCloseTo(tick, SIM1.precision)
        expect(asks[i].price - asks[i - 1].price).toBeCloseTo(tick, SIM1.precision)
      }
    }
  })

  it('同一时刻每次算出来一样；起点之前是空的', () => {
    expect(simDepth(SIM1, NOW)).toEqual(simDepth(SIM1, NOW))
    expect(simDepth(SIM1, SIM_EPOCH - 1)).toEqual({ bids: [], asks: [] })
  })

  it('有墙：偶尔一档挂着几十倍于平常的量，挂得住，过半分钟还在', () => {
    const levels = (time: number) => {
      const { bids, asks } = simDepth(SIM1, time)
      return { bids, asks, typical: median([...bids, ...asks].map((level) => level.amount)) }
    }
    const before = levels(NOW)
    const after = levels(NOW + 30_000)
    const walls = [...before.bids, ...before.asks].filter((level) => level.amount > 10 * before.typical)
    expect(walls.length).toBeGreaterThan(0)
    const later = new Map([...after.bids, ...after.asks].map((level) => [level.price, level.amount]))
    const kept = walls.filter((wall) => (later.get(wall.price) ?? 0) > 10 * after.typical)
    expect(kept.length).toBeGreaterThan(0)
  })
})

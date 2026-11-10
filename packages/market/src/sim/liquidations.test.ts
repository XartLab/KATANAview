// SPDX-License-Identifier: AGPL-3.0-only
import type { Liquidation } from '@katanaview/chart/datafeed'
import { describe, expect, it } from 'vite-plus/test'
import { simLiquidations } from './liquidations'
import { createSimFeed, type SimClock } from './sim-feed'
import { simBars, simInstrumentByRef } from './sim-market'

const NOW = Date.UTC(2026, 9, 8, 3)
const SIM1 = simInstrumentByRef('SIM1USDT-PERP.SIM')!
const HOUR = 3_600_000
const signal = () => new AbortController().signal

describe('模拟强平', () => {
  it('是时间的纯函数：同一段取两次一样；分段取接起来跟整段一样，不重不漏', () => {
    const whole = simLiquidations(SIM1, { start: NOW - HOUR, end: NOW, limit: Infinity, now: NOW })
    expect(whole.length).toBeGreaterThan(100)
    expect(simLiquidations(SIM1, { start: NOW - HOUR, end: NOW, limit: Infinity, now: NOW })).toEqual(whole)
    const middle = NOW - HOUR / 2
    const parts = [
      ...simLiquidations(SIM1, { start: NOW - HOUR, end: middle, limit: Infinity, now: NOW }),
      ...simLiquidations(SIM1, { start: middle + 1, end: NOW, limit: Infinity, now: NOW }),
    ]
    expect(parts).toEqual(whole)
    expect(whole.every((item, index) => index === 0 || item.time >= whole[index - 1].time)).toBe(true)
    expect(new Set(whole.map((item) => item.id)).size).toBe(whole.length)
    // limit 取最近的那几笔；现在之后没有。
    expect(simLiquidations(SIM1, { end: NOW, limit: 5, now: NOW })).toEqual(whole.slice(-5))
    expect(simLiquidations(SIM1, { start: NOW + 1, end: NOW + HOUR, limit: Infinity, now: NOW })).toEqual([])
  })

  it('只有永续有，现货没有', () => {
    const spot = simInstrumentByRef('SIM3USDT.SIM')!
    expect(simLiquidations(spot, { start: NOW - HOUR, end: NOW, limit: Infinity, now: NOW })).toEqual([])
  })

  it('跌时多是多头被强平（卖出），涨时多是空头被强平（买入）；价格在那一秒开收里低的或高的那个', () => {
    const items = simLiquidations(SIM1, { start: NOW - 6 * HOUR, end: NOW, limit: Infinity, now: NOW })
    const minutes = simBars(SIM1, 'M1', { start: NOW - 6 * HOUR, end: NOW, limit: 1000, now: NOW })
    let agree = 0
    let total = 0
    for (const bar of minutes) {
      if (Math.abs(bar.close - bar.open) / bar.open < 0.0005) continue
      for (const item of items) {
        if (item.time < bar.time || item.time >= bar.time + 60_000) continue
        total++
        if ((item.side === 'sell') === bar.close < bar.open) agree++
      }
    }
    expect(total).toBeGreaterThan(100)
    expect(agree / total).toBeGreaterThan(0.7)
    const seconds = simBars(SIM1, 'S1', { start: NOW - 60_000, end: NOW, limit: 100, now: NOW })
    for (const item of items.filter((liquidation) => liquidation.time >= NOW - 60_000)) {
      const bar = seconds.find((second) => second.time === Math.floor(item.time / 1000) * 1000)!
      expect(item.price).toBe(item.side === 'sell' ? Math.min(bar.open, bar.close) : Math.max(bar.open, bar.close))
    }
  })

  it('金额重尾：多数几百美元，偶尔上万', () => {
    const notional = simLiquidations(SIM1, { start: NOW - 6 * HOUR, end: NOW, limit: Infinity, now: NOW })
      .map((item) => item.amount * item.price)
      .sort((a, b) => a - b)
    const at = (share: number) => notional[Math.floor(share * (notional.length - 1))]
    expect(at(0.5)).toBeGreaterThan(200)
    expect(at(0.5)).toBeLessThan(1_000)
    expect(at(0.99)).toBeGreaterThan(5_000)
  })

  it('数据源：取历史、实时按批推 (上次推到的时刻, 现在]，接起来跟历史一样', async () => {
    let now = NOW
    const ticks = new Set<() => void>()
    const clock: SimClock = {
      now: () => now,
      every: (_ms, tick) => {
        ticks.add(tick)
        return () => {
          ticks.delete(tick)
        }
      },
    }
    const feed = createSimFeed(clock)
    expect(
      await feed.getLiquidations!({ symbol: SIM1.ref, start: NOW - HOUR, end: NOW, limit: Infinity, signal: signal() }),
    ).toEqual(simLiquidations(SIM1, { start: NOW - HOUR, end: NOW, limit: Infinity, now: NOW }))
    const batches: Liquidation[][] = []
    const stop = feed.subscribeLiquidations!({ symbol: SIM1.ref }, (items) => batches.push(items))
    for (let i = 0; i < 600; i++) {
      now += 100
      for (const tick of ticks) tick()
    }
    stop()
    expect(ticks.size).toBe(0)
    expect(batches.flat()).toEqual(
      simLiquidations(SIM1, { start: NOW + 1, end: NOW + 60_000, limit: Infinity, now: NOW + 60_000 }),
    )
    expect(batches.flat().length).toBeGreaterThan(0)
  })
})

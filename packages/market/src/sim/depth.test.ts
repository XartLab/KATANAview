// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { SIM_EPOCH } from './minute'
import { simDepth } from './depth'
import { SIM_INSTRUMENTS } from './sim-market'
import { simTrades } from './trades'

const NOW = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const [SIM1, , , SIM4] = SIM_INSTRUMENTS

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

describe('模拟订单簿', () => {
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

  it('最优买卖价就是最近一笔成交的成交后买一卖一，价差里没有挂单；最近 10 档一档不缺', () => {
    const tick = 10 ** -SIM1.precision
    for (let step = 0; step < 200; step += 1) {
      const time = NOW - step * 137
      const [last] = simTrades(SIM1, { end: time, limit: 1, now: time })
      const { bids, asks } = simDepth(SIM1, time)
      expect([bids[0].price, asks[0].price]).toEqual([last.after!.bid, last.after!.ask])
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

  it('合并成热力图那样的档（SIM1 十元一档）看像真订单簿：亮带停在价位上不跟着价格拖尾、不每 100ms 乱跳、按百分位上色大半是冷色', () => {
    // 量法跟热力图一样：100ms 一列、看中间价上下各 10 档，按可见格子的第 20 与第 98 百分位上色（2026-10-07 量的，
    // 改之前：拖尾 8–10 倍、乱跳 15%、偏热 12–14%；改之后 1.3–1.8 倍、8%、5–8%；ATAS Web 上 ES 的偏热 1–7%）。
    const group = 100
    const samples = Array.from({ length: 300 }, (_, i) => {
      const { bids, asks } = simDepth(SIM1, NOW + i * 100, group, 40)
      const cells = new Map([...bids, ...asks].map((level) => [Math.round((level.price * 10) / group), level.amount]))
      return { cells, mid: (Math.round((bids[0].price * 10) / group) + Math.round((asks[0].price * 10) / group)) / 2 }
    })
    const center = Math.round(samples[150].mid)
    const near: number[] = []
    const far: number[] = []
    const values: number[] = []
    let changed = 0
    let pairs = 0
    samples.forEach(({ cells, mid }, i) => {
      for (let level = center - 10; level <= center + 10; level += 1) {
        const amount = cells.get(level) ?? 0
        const before = i > 0 ? (samples[i - 1].cells.get(level) ?? 0) : null
        if (amount > 0) {
          values.push(amount)
          if (Math.abs(level - mid) <= 1) near.push(amount)
          if (Math.abs(level - mid) >= 4) far.push(amount)
        }
        if (before !== null && (amount > 0 || before > 0)) {
          pairs += 1
          if (Math.abs(amount - before) > 0.1 * Math.max(amount, before)) changed += 1
        }
      }
    })
    const sorted = [...values].sort((a, b) => a - b)
    const at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))]
    const [low, high] = [at(0.2), at(0.98)]
    expect(median(near) / median(far)).toBeLessThan(2.5)
    expect(changed / pairs).toBeLessThan(0.12)
    expect(values.filter((value) => (value - low) / (high - low) > 0.6).length / values.length).toBeLessThan(0.1)
  })

  it('合并档位：按桶加起来，买盘往下归、卖盘往上归，每侧只留最优价所在的桶往外 depth 个桶；跟整本合并截断的结果一样', () => {
    for (const instrument of [SIM1, SIM4]) {
      const factor = 10 ** instrument.precision
      for (const [group, depth] of [
        [1, 50],
        [7, 30],
        [100, 400],
      ]) {
        for (let step = 0; step < 20; step += 1) {
          const time = NOW - step * 4321
          const full = simDepth(instrument, time)
          const grouped = simDepth(instrument, time, group, depth)
          const merge = (levels: readonly { price: number; amount: number }[], bucket: (ticks: number) => number) => {
            const out = new Map<number, number>()
            for (const level of levels) {
              const index = bucket(Math.round(level.price * factor))
              out.set(index, (out.get(index) ?? 0) + level.amount)
            }
            return [...out]
          }
          const bids = merge(full.bids, (ticks) => Math.floor(ticks / group))
          const asks = merge(full.asks, (ticks) => Math.ceil(ticks / group))
          const keepBids = bids.filter(([index]) => bids[0][0] - index < depth)
          const keepAsks = asks.filter(([index]) => index - asks[0][0] < depth)
          expect(grouped.bids.map((level) => level.price)).toEqual(keepBids.map(([index]) => (index * group) / factor))
          expect(grouped.asks.map((level) => level.price)).toEqual(keepAsks.map(([index]) => (index * group) / factor))
          grouped.bids.forEach((level, i) => expect(level.amount).toBeCloseTo(keepBids[i][1], 9))
          grouped.asks.forEach((level, i) => expect(level.amount).toBeCloseTo(keepAsks[i][1], 9))
        }
      }
    }
  })
})

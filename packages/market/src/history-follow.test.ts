// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, Trade } from '@katanaview/chart/datafeed'
import { followBars, followTrades, type ClosedBar, type FollowState } from './history-follow'
import { textOf } from './wire/message'

const MIN = 60_000
const T0 = Date.UTC(2026, 9, 10, 12)
const SYMBOL = 'BTC'

function manual(replay: number, start = T0 + 86_400_000) {
  let time = replay
  let now = start
  const ticks = new Set<() => void>()
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    clock: {
      now: () => time,
      confirmed: () => time,
      every: (_ms: number, tick: () => void) => {
        ticks.add(tick)
        return () => void ticks.delete(tick)
      },
    },
    wall: () => now,
    /** 回放走到 time，墙钟走 count 拍，每拍 1 秒。 */
    async go(next: number, count = 3) {
      time = next
      for (let i = 0; i < count; i += 1) {
        now += 1000
        for (const tick of ticks) tick()
        await settle()
      }
    },
  }
}

describe('followTrades', () => {
  it('撮合事务失败后仍从原进度交付这一批，成功后不重送', async () => {
    const time = manual(T0)
    const trade: Trade = { id: 'x', time: T0 + 1, price: 995, amount: 1, side: 'buy' }
    const out: Trade[] = []
    let fail = true
    const follower = followTrades(
      {
        feed: { getBars: async () => [], getTrades: async ({ start = 0 }) => (start <= trade.time ? [trade] : []) },
        ...time,
      },
      { symbol: SYMBOL, after: T0 },
      {
        onItems(items) {
          if (fail) throw new Error('撮合失败')
          out.push(...items)
        },
        onState: () => {},
      },
    )
    await time.go(T0, 1)
    await expect(time.go(T0 + 2, 1)).rejects.toThrow('撮合失败')
    expect(follower.caughtUp()).toBe(false)
    fail = false
    await time.go(T0 + 3)
    expect(out).toEqual([trade])
    expect(follower.caughtUp()).toBe(true)
    follower.stop()
  })

  it('一窗的笔数到了上限（只给最近的那些）就缩窗重取，一笔不少、不重', async () => {
    const all = Array.from({ length: 23_000 }, (_, i): Trade => ({
      id: String(i),
      time: T0 + 1 + i,
      price: 1,
      amount: 1,
      side: 'buy',
    }))
    const time = manual(T0)
    const out: Trade[] = []
    const through: number[] = []
    const follower = followTrades(
      {
        feed: {
          getBars: async () => [],
          getTrades: async ({ start = 0, end = 0, limit }) =>
            all.filter((trade) => trade.time >= start && trade.time <= end).slice(-limit),
        },
        ...time,
      },
      { symbol: SYMBOL, after: T0 },
      {
        onItems: (items, to) => {
          out.push(...items)
          through.push(to)
        },
        onState: () => {},
      },
    )
    await time.go(T0 + 30_000, 60)
    expect(out.map((trade) => trade.id)).toEqual(all.map((trade) => trade.id))
    expect(through.at(-1)).toBe(T0 + 30_000)
    follower.stop()
  })

  it('接着的那一刻数据源已经给不了：说原因，不跳过那一段', async () => {
    const time = manual(T0)
    const states: FollowState[] = []
    const out: Trade[] = []
    followTrades(
      {
        feed: { getBars: async () => [], getTrades: async () => [] },
        ...time,
        tradesFrom: () => ({ time: T0 + MIN, text: '只有最近 48 小时' }),
      },
      { symbol: SYMBOL, after: T0 },
      { onItems: (items) => out.push(...items), onState: (state) => states.push(state) },
    )
    await time.go(T0 + 5 * MIN)
    const last = states.at(-1)
    expect(last && typeof last === 'object' && textOf(last.failed)).toContain('只有最近 48 小时')
    expect(out).toEqual([])
  })
})

describe('followBars', () => {
  const bar = (time: number): Bar => ({ time, open: 1, high: 2, low: 1, close: 1, volume: 1 })

  it('刚收盘的那一根源里还没有：等它，不当成没有跳过去；早就过了的缺口直接过', async () => {
    const time = manual(T0 + 30_000, T0 + MIN)
    const kept = [bar(T0)]
    const out: ClosedBar[] = []
    let through = 0
    followBars(
      {
        feed: {
          getBars: async ({ start = 0, end = 0 }) => kept.filter((item) => item.time >= start && item.time <= end),
        },
        ...time,
      },
      { symbol: SYMBOL, interval: 'M1', after: T0 + 30_000 },
      {
        onItems: (items, to) => {
          out.push(...items)
          through = to
        },
        onState: () => {},
      },
    )
    // 墙钟 12:02:10，12:01 那根刚收盘、还没落库
    await time.go(T0 + 3 * MIN, 70)
    expect(out.map((item) => item.time)).toEqual([T0])
    expect(through).toBeLessThan(T0 + 2 * MIN)
    kept.push(bar(T0 + MIN))
    await time.go(T0 + 3 * MIN, 5)
    expect(out.map((item) => item.time)).toEqual([T0, T0 + MIN])
    // 12:02 那根一直没有：过了一分多钟当成真没有
    await time.go(T0 + 3 * MIN, 130)
    expect(through).toBe(T0 + 3 * MIN)
  })
})

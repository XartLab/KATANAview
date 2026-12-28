// SPDX-License-Identifier: AGPL-3.0-only
// 内置五档（#2768）：批量取按 50 只一批串行、单只订阅推整本且盘口没变不重推、腾讯时间换成 epoch。不连外网。
import { describe, expect, it, vi } from 'vite-plus/test'
import type { DepthUpdate } from '@katanaview/market/wire/datafeed'
import { createDepth, stampTime } from './depth.ts'
import { tencentSymbol, type AshareSymbol } from './symbols.ts'
import type { Tencent, TencentDepth } from './tencent.ts'

const depthOf = (price: number): TencentDepth => ({
  last: price,
  prevClose: 10,
  stamp: '20261207100000',
  halted: false,
  bids: [{ price, qty: 100 }],
  asks: [],
})

function fakeTencent(prices: () => number) {
  const batches: number[] = []
  const tencent = {
    depth: async (symbols: readonly AshareSymbol[]) => {
      batches.push(symbols.length)
      return new Map(symbols.map((symbol) => [tencentSymbol(symbol), depthOf(prices())]))
    },
  } as unknown as Tencent
  return { tencent, batches }
}

describe('内置五档', () => {
  it('腾讯的行情时间是北京时间', () => {
    expect(new Date(stampTime('20261207100000')).toISOString()).toBe('2026-12-07T02:00:00.000Z')
  })

  it('批量取 120 只：50、50、20 三批，ref 对回去', async () => {
    const { tencent, batches } = fakeTencent(() => 11)
    const refs = Array.from({ length: 120 }, (_, index) => `${String(600000 + index)}.XSHG`)
    const found = await createDepth({ tencent }).batch([...refs, 'BTC-USDT@sim'])
    expect(batches).toEqual([50, 50, 20])
    expect(found.size).toBe(120)
    expect(found.get('600007.XSHG')).toMatchObject({
      last: 11,
      prevClose: 10,
      time: Date.parse('2026-12-07T02:00:00Z'),
    })
  })

  it('单只订阅：先推整本，盘口没变不重推，变了再推', async () => {
    vi.useFakeTimers()
    try {
      let price = 11
      const { tencent } = fakeTencent(() => price)
      const updates: DepthUpdate[] = []
      const statuses: boolean[] = []
      // 盘中（2026-12-07 星期一 10:00 北京时间）：5 秒一轮。
      const now = () => Date.parse('2026-12-07T02:00:00Z')
      const stop = createDepth({ tencent, now }).subscribe(
        { symbol: '600001.XSHG' },
        (update) => updates.push(update),
        (live) => statuses.push(live),
      )
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(updates).toHaveLength(1)
      expect(updates[0]).toMatchObject({ snapshot: true, bids: [{ price: 11, amount: 100 }], asks: [] })
      price = 10.9
      await vi.advanceTimersByTimeAsync(5_000)
      expect(updates).toHaveLength(2)
      expect(statuses).toEqual([true])
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('第一轮就取不到也报断开并带原因，之后取到了报恢复', async () => {
    vi.useFakeTimers()
    try {
      let down = true
      const { tencent } = fakeTencent(() => 11)
      const real = tencent.depth.bind(tencent)
      tencent.depth = (async (...args: Parameters<typeof real>) => {
        if (down) throw new Error('tencent 503')
        return real(...args)
      }) as typeof tencent.depth
      const statuses: unknown[][] = []
      const stop = createDepth({ tencent, now: () => Date.parse('2026-12-07T02:00:00Z') }).subscribe(
        { symbol: '600001.XSHG' },
        () => {},
        (live, message) => statuses.push([live, message]),
      )
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(statuses).toEqual([[false, 'tencent 503']])
      down = false
      await vi.advanceTimersByTimeAsync(5_000)
      expect(statuses).toEqual([
        [false, 'tencent 503'],
        [true, undefined],
      ])
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('上游回了但没有这只：算没取到，不报恢复；拿到了才报恢复，盘口跟断线前一样也算', async () => {
    vi.useFakeTimers()
    try {
      let answer: 'quote' | 'error' | 'missing' = 'quote'
      const { tencent } = fakeTencent(() => 11)
      const real = tencent.depth.bind(tencent)
      tencent.depth = (async (...args: Parameters<typeof real>) => {
        if (answer === 'error') throw new Error('tencent 503')
        return answer === 'missing' ? new Map() : real(...args)
      }) as typeof tencent.depth
      const statuses: boolean[] = []
      const updates: DepthUpdate[] = []
      const stop = createDepth({ tencent, now: () => Date.parse('2026-12-07T02:00:00Z') }).subscribe(
        { symbol: '600001.XSHG' },
        (update) => updates.push(update),
        (live) => statuses.push(live),
      )
      await vi.advanceTimersByTimeAsync(0)
      for (const next of ['error', 'missing', 'missing'] as const) {
        answer = next
        await vi.advanceTimersByTimeAsync(5_000)
      }
      expect(statuses).toEqual([true, false])
      answer = 'quote'
      await vi.advanceTimersByTimeAsync(5_000)
      expect(statuses).toEqual([true, false, true])
      expect(updates).toHaveLength(1)
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('第一轮就没有这只：报断开并写明原因', async () => {
    vi.useFakeTimers()
    try {
      const { tencent } = fakeTencent(() => 11)
      tencent.depth = (async () => new Map()) as typeof tencent.depth
      const statuses: unknown[][] = []
      const stop = createDepth({ tencent }).subscribe(
        { symbol: '600001.XSHG' },
        () => {},
        (live, message) => statuses.push([live, message]),
      )
      await vi.advanceTimersByTimeAsync(0)
      expect(statuses).toEqual([[false, '腾讯没回这只的五档']])
      stop()
    } finally {
      vi.useRealTimers()
    }
  })
})

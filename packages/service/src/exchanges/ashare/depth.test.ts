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
})

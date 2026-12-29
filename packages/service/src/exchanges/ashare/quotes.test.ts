// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { pollQuotes } from './quotes.ts'

const AUCTION = Date.parse('2026-12-25T14:57:01+08:00')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(AUCTION)
})
afterEach(() => {
  vi.useRealTimers()
})

it('收盘竞价时价量不动：交易所时刻往前走就给撮合再推一次，时刻也没动才不推（#2453）', async () => {
  let quoteTime = AUCTION - 2_000
  const pushed: (number | undefined)[] = []
  const quote = (): Quote24h => ({ last: 10.41, changePercent: 1, quoteVolume: 1e8, quoteTime })
  const quotes = pollQuotes({}, (batch) => Promise.resolve(new Map(batch.map(([ref]) => [ref, quote()]))))
  const shown = vi.fn()
  const off = quotes.subscribe(['600001.XSHG'], shown)
  const stop = quotes.subscribeTicks(['600001.XSHG'], (map) => pushed.push(map.get('600001.XSHG')?.quoteTime))
  await vi.advanceTimersByTimeAsync(0)
  quoteTime += 5_000
  await vi.advanceTimersByTimeAsync(5_000)
  await vi.advanceTimersByTimeAsync(5_000)
  stop()
  off()
  // 界面那一路价没变不重推。
  expect(shown).toHaveBeenCalledTimes(1)
  expect(pushed).toEqual([AUCTION - 2_000, AUCTION + 3_000])
})

it('盯价的订阅每一轮都推，价和时刻都没变也推', async () => {
  let pushes = 0
  const quotes = pollQuotes(
    {
      now: () => Date.parse('2026-09-28T02:00:00Z'),
      polling: { enabled: () => true, quoteMs: () => 5, onChange: () => () => {} } as never,
    },
    async (batch) => new Map(batch.map(([ref]) => [ref, { last: 10, changePercent: 0, quoteVolume: 1 }])),
  )
  const stop = quotes.subscribeEvery(['600519.XSHG'], () => (pushes += 1))
  await vi.waitFor(() => expect(pushes).toBeGreaterThan(2))
  stop()
})

it('取不到时报断开带原因，取到了报恢复', async () => {
  let down = false
  const quote: Quote24h = { last: 10, changePercent: 0, quoteVolume: 1, quoteTime: AUCTION }
  const quotes = pollQuotes({}, (batch) =>
    down ? Promise.reject(new Error('tencent 503')) : Promise.resolve(new Map(batch.map(([ref]) => [ref, quote]))),
  )
  const statuses: unknown[][] = []
  const off = quotes.subscribe(
    ['600001.XSHG'],
    () => {},
    (live, message) => statuses.push([live, message]),
  )
  await vi.advanceTimersByTimeAsync(0)
  down = true
  await vi.advanceTimersByTimeAsync(5_000)
  down = false
  await vi.advanceTimersByTimeAsync(5_000)
  off()
  expect(statuses).toEqual([
    [false, 'tencent 503'],
    [true, undefined],
  ])
})

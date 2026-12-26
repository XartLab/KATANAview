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

it('收盘竞价时价量不动：交易所时刻往前走就再推一次，时刻也没动才不推（#2453）', async () => {
  let quoteTime = AUCTION - 2_000
  const pushed: (number | undefined)[] = []
  const quote = (): Quote24h => ({ last: 10.41, changePercent: 1, quoteVolume: 1e8, quoteTime })
  const quotes = pollQuotes({}, (batch) => Promise.resolve(new Map(batch.map(([ref]) => [ref, quote()]))))
  const stop = quotes.subscribe(['600001.XSHG'], (map) => pushed.push(map.get('600001.XSHG')?.quoteTime))
  await vi.advanceTimersByTimeAsync(0)
  quoteTime += 5_000
  await vi.advanceTimersByTimeAsync(5_000)
  await vi.advanceTimersByTimeAsync(5_000)
  stop()
  expect(pushed).toEqual([AUCTION - 2_000, AUCTION + 3_000])
})

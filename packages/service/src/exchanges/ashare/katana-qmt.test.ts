// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { katanaQmtSource } from './katana-qmt.ts'

it('报价不动时每轮通知盯价，五档剔除空价并从手转成股', async () => {
  vi.useFakeTimers()
  const time = Date.parse('2026-09-28T02:00:00Z')
  const tick = {
    time,
    lastPrice: 10,
    lastClose: 8,
    amount: 100,
    bidPrice: [9, 0],
    bidVol: [2, 0],
    askPrice: [11],
    askVol: [1],
  }
  const read = vi.fn(async () => ({ '600519.SH': tick }))
  const provider = katanaQmtSource({ enabled: () => true, quoteMs: () => 5, onChange: () => () => {} } as never, read)
  const source = provider.open({ now: () => time, every: () => () => {} })
  const updates = vi.fn()
  const depth = vi.fn()
  const stop = source.watchQuotes!(['600519.XSHG'], updates)
  const stopDepth = source.subscribeDepth!({ symbol: '600519.XSHG' }, depth)
  try {
    await vi.advanceTimersByTimeAsync(15)
    expect(read).toHaveBeenCalledWith(['600519.SH'], expect.any(AbortSignal))
    expect(updates.mock.calls.length).toBeGreaterThan(1)
    expect(updates.mock.calls[0]![0].get('600519.XSHG')).toMatchObject({ last: 10, changePercent: 25, quoteTime: time })
    expect(depth).toHaveBeenCalledWith({
      time,
      snapshot: true,
      bids: [{ price: 9, amount: 200 }],
      asks: [{ price: 11, amount: 100 }],
    })
  } finally {
    stop()
    stopDepth()
    vi.useRealTimers()
  }
})

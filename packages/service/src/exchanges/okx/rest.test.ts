// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { startFakeOkx, type FakeOkx } from '../../dev/fake-okx.ts'
import { createOkxRest } from './rest.ts'

// 公开 REST 的限频走通用的限频器（exchanges/limiter.ts）：candles 两秒窗口里最多 33 次，多的排队等窗口滑过去。

let fake: FakeOkx | null = null
// 限频器用 Date.now 判窗口。只冻结 Date（定时器与网络照常）：窗口永远不滑，排队的那条在任何机器负载下都不会被放行，
// 不再靠「等 300 毫秒数完成了几条」猜（机器忙时 33 条还没回来，数出 20）。
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(async () => {
  vi.useRealTimers()
  await fake?.close()
  fake = null
})

/** 等到完成数到 want（超时就让断言失败），再让出一小会儿，给「不该再多出来的」那条留出被放行的机会。 */
const settled = async (calls: Promise<unknown>[], want: number) => {
  let done = 0
  for (const call of calls) void call.then(() => (done += 1))
  await vi.waitFor(() => expect(done).toBeGreaterThanOrEqual(want), { timeout: 20_000, interval: 10 })
  await new Promise((resolve) => setTimeout(resolve, 50))
  return done
}

describe('公开 REST 的限频', () => {
  it('candles 一个窗口里超过 33 次的排队，不发出去', async () => {
    const okx = (fake = await startFakeOkx())
    const rest = createOkxRest({ baseUrl: okx.url })
    const calls = Array.from({ length: 34 }, () =>
      rest.candles({ instId: 'BTC-USDT', bar: '1m', limit: 10, history: false }),
    )
    expect(await settled(calls, 33)).toBe(33)
    expect(okx.requests.filter((item) => item.path === '/api/v5/market/candles')).toHaveLength(33)
    expect(rest.queuedRequests()).toEqual([
      { scope: 'candles', queued: 1 },
      { scope: 'history-candles', queued: 0 },
      { scope: 'history-trades', queued: 0 },
      { scope: 'funding-history', queued: 0 },
      { scope: 'oi-history', queued: 0 },
    ])
  })
  it('rateLimit: false 时不排队', async () => {
    const okx = (fake = await startFakeOkx())
    const rest = createOkxRest({ baseUrl: okx.url, rateLimit: false })
    const calls = Array.from({ length: 34 }, () =>
      rest.candles({ instId: 'BTC-USDT', bar: '1m', limit: 10, history: false }),
    )
    expect(await settled(calls, 34)).toBe(34)
  })
  it('每个限频类别都单独返回等待数；关闭限频时各类别为零', () => {
    const rest = createOkxRest({ rateLimit: false })
    expect(rest.queuedRequests()).toEqual([
      { scope: 'candles', queued: 0 },
      { scope: 'history-candles', queued: 0 },
      { scope: 'history-trades', queued: 0 },
      { scope: 'funding-history', queued: 0 },
      { scope: 'oi-history', queued: 0 },
    ])
  })
})

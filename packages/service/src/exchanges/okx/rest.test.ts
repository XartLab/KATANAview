// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeOkx, type FakeOkx } from '../../dev/fake-okx.ts'
import { createOkxRest } from './rest.ts'

// 公开 REST 的限频走通用的限频器（exchanges/limiter.ts）：candles 两秒窗口里最多 33 次，多的排队等窗口滑过去。

let fake: FakeOkx | null = null
afterEach(async () => {
  await fake?.close()
  fake = null
})

const settled = async (calls: Promise<unknown>[]) => {
  let done = 0
  for (const call of calls) void call.then(() => (done += 1))
  await new Promise((resolve) => setTimeout(resolve, 300))
  return done
}

describe('公开 REST 的限频', () => {
  it('candles 一个窗口里超过 33 次的排队，不发出去', async () => {
    const okx = (fake = await startFakeOkx())
    const rest = createOkxRest({ baseUrl: okx.url })
    const calls = Array.from({ length: 34 }, () =>
      rest.candles({ instId: 'BTC-USDT', bar: '1m', limit: 10, history: false }),
    )
    expect(await settled(calls)).toBe(33)
    expect(okx.requests.filter((item) => item.path === '/api/v5/market/candles')).toHaveLength(33)
  })

  it('rateLimit: false 时不排队', async () => {
    const okx = (fake = await startFakeOkx())
    const rest = createOkxRest({ baseUrl: okx.url, rateLimit: false })
    const calls = Array.from({ length: 34 }, () =>
      rest.candles({ instId: 'BTC-USDT', bar: '1m', limit: 10, history: false }),
    )
    expect(await settled(calls)).toBe(34)
  })
})

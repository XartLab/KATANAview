// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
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
  })

  it('rateLimit: false 时不排队', async () => {
    const okx = (fake = await startFakeOkx())
    const rest = createOkxRest({ baseUrl: okx.url, rateLimit: false })
    const calls = Array.from({ length: 34 }, () =>
      rest.candles({ instId: 'BTC-USDT', bar: '1m', limit: 10, history: false }),
    )
    expect(await settled(calls, 34)).toBe(34)
  })

  it('被 OKX 限频（50011）的那一次等一等重发，别的错误照样立刻报', async () => {
    const answers = [
      [429, { code: '50011', msg: 'Too Many Requests', data: [] }],
      [200, { code: '0', msg: '', data: [{ tradeId: '7' }] }],
      [400, { code: '51001', msg: 'Instrument ID does not exist', data: [] }],
    ] as const
    let asked = 0
    const server = createServer((_request, response) => {
      const [status, body] = answers[asked++]
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const rest = createOkxRest({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
      const page = () => rest.historyTrades({ instId: 'BTC-USDT-SWAP', by: 'id', after: '8', limit: 100 })
      expect(await page()).toEqual([{ tradeId: '7' }])
      expect(asked).toBe(2)
      vi.setSystemTime(Date.now() + 5_000)
      await expect(page()).rejects.toThrow('51001')
      expect(asked).toBe(3)
    } finally {
      server.close()
    }
  })
})

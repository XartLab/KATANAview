// SPDX-License-Identifier: AGPL-3.0-only
import type { Order } from '@katanaview/ledger'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { createUnanswered, wasThere, type Answer } from './unanswered.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const order = (id: string) => ({ id }) as Order

it('核实到一半账户连上了：这一轮跳过的那张接着问，不等下一次断线', async () => {
  let connected = false
  let pending = [order('a'), order('b')]
  const asked: string[] = []
  const unanswered = createUnanswered({
    landsMs: 1_000,
    pending: () => pending,
    async ask({ id }): Promise<Answer> {
      if (id === 'a' && !connected) return 'offline'
      await new Promise((resolve) => setTimeout(resolve, 100))
      asked.push(id)
      pending = pending.filter((item) => item.id !== id)
      return 'settled'
    },
    undelivered() {},
  })
  unanswered.verify()
  await vi.advanceTimersByTimeAsync(50)
  connected = true
  unanswered.verify()
  await vi.advanceTimersByTimeAsync(300)
  expect(asked).toEqual(['b', 'a'])
})

it('账户没连上时不空转，连上再问', async () => {
  const ask = vi.fn((): Promise<Answer> => Promise.resolve('offline'))
  const unanswered = createUnanswered({ landsMs: 1_000, pending: () => [order('a')], ask, undelivered() {} })
  unanswered.lost('a')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(ask).toHaveBeenCalledTimes(1)
  unanswered.verify()
  await vi.advanceTimersByTimeAsync(0)
  expect(ask).toHaveBeenCalledTimes(2)
})

it.each(['emul:o-1', 'bracket:o-1', 'bracket:o-1:oco', 'oco:o-1', 'held:o-1'])(
  '台账自己写的占位 %s 不算交易所报过',
  (exchangeOrderId) => {
    expect(wasThere({ exchangeOrderId, filledQty: '0' })).toBe(false)
  },
)

it.each(['BTCUSDT-PERP/123', '1234567890'])('交易所给的委托号 %s 算', (exchangeOrderId) => {
  expect(wasThere({ exchangeOrderId, filledQty: '0' })).toBe(true)
})

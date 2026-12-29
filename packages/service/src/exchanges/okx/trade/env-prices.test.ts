// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { createEnvPrices } from './env-prices.ts'

function source(price: string) {
  const marks = new Set<(instId: string) => void>()
  const lasts = new Set<(instId: string) => void>()
  const watched: string[] = []
  const on = (set: typeof marks) => (listener: (instId: string) => void) => {
    set.add(listener)
    return () => void set.delete(listener)
  }
  return {
    watched,
    push: () => [...marks, ...lasts].forEach((listener) => listener('X')),
    mark: {
      watch: (id: string) => void watched.push(`mark:${id}`),
      price: () => price,
      at: () => 1,
      onPrice: on(marks),
      close: () => {},
    },
    quotes: {
      watch: (id: string) => void watched.push(`last:${id}`),
      get: () => ({ last: price, bid: null, ask: null, time: 1 }),
      onPrice: on(lasts),
      close: () => {},
    },
  }
}

it('模拟账户只用模拟盘的价，换到实盘账户才用实盘的；没连着没有价', () => {
  const demo = source('94.28')
  const live = source('95.05')
  let env: 'demo' | 'live' | null = null
  const prices = createEnvPrices(() => env, { demo, live })
  const moved = vi.fn()
  prices.mark.onPrice(moved)
  prices.quotes.onPrice(moved)
  prices.mark.watch('X')
  prices.quotes.watch('X')
  expect([prices.mark.price('X'), prices.quotes.get('X')]).toEqual([null, null])
  expect([...demo.watched, ...live.watched]).toEqual([])

  env = 'demo'
  prices.sync()
  expect(demo.watched).toEqual(['mark:X', 'last:X'])
  expect(live.watched).toEqual([])
  expect([prices.mark.price('X'), prices.quotes.get('X')?.last]).toEqual(['94.28', '94.28'])
  live.push()
  expect(moved).not.toHaveBeenCalled()
  demo.push()
  expect(moved).toHaveBeenCalledTimes(2)

  env = 'live'
  prices.sync()
  expect(live.watched).toEqual(['mark:X', 'last:X'])
  expect(prices.mark.price('X')).toBe('95.05')
})

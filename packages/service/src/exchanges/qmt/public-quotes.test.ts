// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import { expect, it } from 'vite-plus/test'
import { createPublicQuotes } from './public-quotes.ts'

const PF = '600000.XSHG'
const NOW = Date.parse('2026-11-06T10:00:00+08:00')

function rig() {
  let at = NOW
  let push: (quote: Partial<Quote24h>) => void = () => {}
  let status: (live: boolean) => void = () => {}
  let open = 0
  const quotes = createPublicQuotes(
    () => ({
      watchQuotes: (_refs, onQuotes, onStatus) => {
        open += 1
        push = (quote) =>
          onQuotes(new Map([[PF, { last: 9.8, changePercent: 0, quoteVolume: 0, quoteTime: at, ...quote }]]))
        status = (live) => onStatus?.(live)
        return () => void (open -= 1)
      },
    }),
    () => at,
  )
  return {
    quotes,
    push: (quote: Partial<Quote24h> = {}) => push(quote),
    status: (live: boolean) => status(live),
    to: (time: number) => (at = time),
    open: () => open,
  }
}

it('没订没有价；订了记最新价和收到的时刻，价没变时刻也往前走；同一品种只订一次，关掉就退订', () => {
  const t = rig()
  expect(t.quotes.get(PF)).toBeNull()
  t.quotes.watch(PF)
  t.quotes.watch(PF)
  expect(t.open()).toBe(1)
  t.push()
  t.to(NOW + 5_000)
  t.push()
  expect(t.quotes.get(PF)).toEqual({ book: null, last: { price: '9.8', time: NOW + 5_000 }, mark: null })
  t.quotes.close()
  expect(t.open()).toBe(0)
  expect(t.quotes.get(PF)).toBeNull()
})

it('行情源抛错：当作没有行情，不往外抛；源恢复以后重订', () => {
  let broken = true
  const errors: unknown[] = []
  const quotes = createPublicQuotes(
    () => ({
      watchQuotes: (_refs, onQuotes) => {
        if (broken) throw new Error('选的行情源不在了')
        onQuotes(new Map([[PF, { last: 9.8, changePercent: 0, quoteVolume: 0 }]]))
        return () => {}
      },
    }),
    () => NOW,
    (_message, error) => errors.push(error),
  )
  quotes.watch(PF)
  expect(quotes.get(PF)).toBeNull()
  expect(errors).toHaveLength(1)
  broken = false
  quotes.watch(PF)
  expect(quotes.get(PF)?.last?.price).toBe('9.8')

  const gone = createPublicQuotes(() => {
    throw new Error('范围已关')
  })
  gone.watch(PF)
  expect(gone.get(PF)).toBeNull()
})

it('断了、停牌、还是前一个交易日的价：没有，不拿旧价顶替', () => {
  const t = rig()
  t.quotes.watch(PF)
  t.push()
  t.status(false)
  expect(t.quotes.get(PF)).toBeNull()
  t.push()
  t.push({ halted: true })
  expect(t.quotes.get(PF)).toBeNull()
  t.push()
  t.push({ quoteTime: NOW - 86_400_000 })
  expect(t.quotes.get(PF)).toBeNull()
})

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { withReferences } from './search-directory'

const apple: Instrument = {
  ref: 'AAPL.XNAS',
  category: 'stocks',
  product: 'spot',
  venue: 'XNAS',
  base: 'AAPL',
  code: 'AAPL',
  symbol: 'AAPL',
  quote: 'USD',
  precision: 4,
  tickSize: 0,
}
const quote: Quote24h = { last: 123, changePercent: 1, quoteVolume: 1234 }
const entry = { pending: false, part: { instruments: [apple], quotes: new Map([[apple.ref, quote]]) } }
it('没有行情连接也能找到品种。一个公开源没有返回，不阻塞其他目录', () => {
  const state = withReferences(null, ['us', 'hk'], new Map([['us', entry]]))!
  expect(state.status).toBe('ready')
  expect(state.referenceRefs?.has(apple.ref)).toBe(true)
  expect(state.pending).toEqual(['reference:hk'])
  expect(state.sources).toEqual([])
  expect(state.instruments).toEqual([apple])
})
it('同一品种的实时定义和报价优先。参考报价不填补实时源的空值', () => {
  const current = { ...apple, tickSize: 0.01 }
  const live = {
    status: 'ready' as const,
    refreshing: false,
    instruments: [current],
    byRef: new Map([[apple.ref, current]]),
    quotes: new Map<string, Quote24h>(),
    failures: [],
    sources: ['service:alpaca'],
    loadedAt: 0,
  }
  const result = withReferences(live, ['us'], new Map([['us', entry]]))!
  expect(result.instruments).toEqual([current])
  expect(result.quotes.has(apple.ref)).toBe(false)
  expect(result.referenceRefs?.size).toBe(0)
  expect(live.instruments).toHaveLength(1)
})

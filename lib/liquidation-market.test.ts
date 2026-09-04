import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createLiquidationMarketSource,
  parseForceOrderBatch,
  parseForceOrderPayload,
  seedLiquidations,
  type LiquidationSocket,
} from './liquidation-market'

class FakeSocket implements LiquidationSocket {
  static instances: FakeSocket[] = []
  readonly url: string
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeSocket.instances.push(this)
  }

  open(): void {
    this.onopen?.()
  }

  message(data: unknown): void {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })
  }

  error(): void {
    this.onerror?.()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.onclose?.()
  }
}

const forceOrder = (overrides: Record<string, unknown> = {}) => ({
  e: 'forceOrder',
  E: 1568014460893,
  o: { s: 'BTCUSDT', S: 'SELL', o: 'LIMIT', f: 'IOC', q: '0.014', p: '9910', ap: '9912', X: 'FILLED', l: '0.014', z: '0.014', T: 1568014460893, ...overrides },
})

beforeEach(() => {
  FakeSocket.instances = []
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('parseForceOrderPayload', () => {
  it('decodes a real Binance forceOrder envelope to a canonical event', () => {
    const event = parseForceOrderPayload(forceOrder(), 'BTC-USDT')
    expect(event).toEqual({
      symbol: 'BTC-USDT',
      side: 'sell',
      price: 9912,
      qty: 0.014,
      notional: 9912 * 0.014,
      time: 1568014460893,
    })
  })

  it('maps SELL → sell and BUY → buy', () => {
    expect(parseForceOrderPayload(forceOrder({ S: 'SELL' }), 'BTCUSDT').side).toBe('sell')
    expect(parseForceOrderPayload(forceOrder({ S: 'BUY' }), 'btcusdt').side).toBe('buy')
  })

  it('falls back from average price to order price and from z to q', () => {
    const withAvg = parseForceOrderPayload(forceOrder({ ap: '9912', p: '9900' }), 'BTC-USDT')
    expect(withAvg.price).toBe(9912)
    const withoutAvg = parseForceOrderPayload(forceOrder({ ap: undefined, p: '9900', z: '0.014', q: '0.02' }), 'BTC-USDT')
    expect(withoutAvg.price).toBe(9900)
  })

  it('rejects malformed, mismatched, and unsupported payloads', () => {
    expect(() => parseForceOrderPayload('{')).toThrow(/malformed JSON/)
    expect(() => parseForceOrderPayload({})).toThrow(/missing order/)
    expect(() => parseForceOrderPayload(forceOrder({ S: 'LONG' }))).toThrow(/invalid side/)
    expect(() => parseForceOrderPayload(forceOrder({ s: 'ETHUSDT' }), 'BTCUSDT')).toThrow(/symbol mismatch/)
    expect(() => parseForceOrderPayload(forceOrder({ s: 'FOOUSDT' }))).toThrow(/unsupported/)
    expect(() => parseForceOrderPayload(forceOrder({ ap: '0' }))).toThrow(/invalid price/)
    expect(() => parseForceOrderPayload(forceOrder({ z: '0' }))).toThrow(/invalid quantity/)
    expect(() => parseForceOrderPayload(forceOrder({ T: -1 }))).toThrow(/invalid time/)
  })
})

describe('parseForceOrderBatch', () => {
  it('handles a single envelope, an array, and a combined-stream wrapper', () => {
    const single = forceOrder({ T: 2 })
    const array = [forceOrder({ S: 'BUY', p: '9900', z: '0.1', T: 1 }), forceOrder({ T: 2 })]
    const combined = { stream: '!forceOrder@arr', data: array }

    expect(parseForceOrderBatch(single)).toEqual([
      { symbol: 'BTC-USDT', side: 'sell', price: 9912, qty: 0.014, notional: 9912 * 0.014, time: 2 },
    ])
    // newest-first ordering
    expect(parseForceOrderBatch(array).map((event) => event.side)).toEqual(['sell', 'buy'])
    expect(parseForceOrderBatch(combined).map((event) => event.side)).toEqual(['sell', 'buy'])
  })

  it('skips invalid and non-whitelisted rows without dropping the batch', () => {
    const batch = [
      forceOrder({ T: 2 }),
      { o: { s: 'FOOUSDT', S: 'SELL', p: '1', z: '1', T: 1 } },
      { bad: true },
    ]
    const events = parseForceOrderBatch(batch)
    expect(events).toHaveLength(1)
    expect(events[0].symbol).toBe('BTC-USDT')
  })

  it('returns empty for unparsable input', () => {
    expect(parseForceOrderBatch('not json')).toEqual([])
    expect(parseForceOrderBatch(42)).toEqual([])
  })
})

describe('seedLiquidations', () => {
  it('is deterministic for the same inputs and newest-first', () => {
    const a = seedLiquidations('BTC-USDT', 64000, 0.5, 1_000_000, 12)
    const b = seedLiquidations('BTC-USDT', 64000, 0.5, 1_000_000, 12)
    expect(a).toEqual(b)
    expect(a).toHaveLength(12)
    const times = a.map((event) => event.time)
    expect([...times].sort((x, y) => y - x)).toEqual(times)
    for (const event of a) {
      expect(event.symbol).toBe('BTC-USDT')
      expect(event.side).toMatch(/^buy|sell$/)
      expect(event.price).toBeGreaterThan(0)
      expect(event.notional).toBe(Math.round(event.price * event.qty * 100) / 100)
      expect(event.time).toBeLessThanOrEqual(1_000_000)
    }
  })

  it('spreads prices around the anchor price', () => {
    const events = seedLiquidations('BTC-USDT', 64000, 0.5, 0, 20)
    const prices = events.map((event) => event.price)
    expect(Math.min(...prices)).toBeGreaterThanOrEqual(64000 - 12 * 0.5)
    expect(Math.max(...prices)).toBeLessThanOrEqual(64000 + 12 * 0.5)
  })
})

describe('createLiquidationMarketSource', () => {
  it('returns UNAVAILABLE + UNSUPPORTED for a non-whitelisted symbol', async () => {
    const source = createLiquidationMarketSource({ webSocket: (url) => new FakeSocket(url) })
    try {
      const result = await source.fetchLiquidationEvents({ symbol: 'AAPL' })
      expect(result.status).toBe('UNAVAILABLE')
      expect(result.error?.code).toBe('UNSUPPORTED')
      expect(result.events).toEqual([])
    } finally {
      source.dispose()
    }
  })

  it('returns UNAVAILABLE + WEBSOCKET_UNAVAILABLE when no WebSocket exists', async () => {
    const previous = (globalThis as { WebSocket?: unknown }).WebSocket
    ;(globalThis as { WebSocket?: unknown }).WebSocket = undefined
    const source = createLiquidationMarketSource()
    try {
      const result = await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' })
      expect(result.status).toBe('UNAVAILABLE')
      expect(result.error?.code).toBe('WEBSOCKET_UNAVAILABLE')
    } finally {
      source.dispose()
      if (previous === undefined) delete (globalThis as { WebSocket?: unknown }).WebSocket
      else (globalThis as { WebSocket?: unknown }).WebSocket = previous
    }
  })

  it('transitions STALE → LIVE on real events → STALE when idle', async () => {
    let nowMs = 1_000_000
    const source = createLiquidationMarketSource({
      webSocket: (url) => new FakeSocket(url),
      now: () => nowMs,
      staleAfterMs: 5000,
    })
    try {
      // connect() runs lazily on the first fetch → socket exists but not open yet
      const connecting = await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' })
      expect(connecting.status).toBe('STALE')
      const socket = FakeSocket.instances[0]
      expect(socket).toBeDefined()

      socket.open()
      socket.message(forceOrder({ p: '64000', ap: '64000', z: '0.014', T: nowMs - 1000 }))
      const live = await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' })
      expect(live.status).toBe('LIVE')
      expect(live.error).toBeUndefined()
      expect(live.events[0]).toMatchObject({ symbol: 'BTC-USDT', side: 'sell', price: 64000, qty: 0.014 })
      expect(live.cursor).toContain('BTCUSDT')

      nowMs += 6000
      const stale = await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' })
      expect(stale.status).toBe('STALE')
      expect(stale.error?.code).toBe('TIMEOUT')
      // event is retained so the panel can still render it under a STALE badge
      expect(stale.events[0].time).toBe(nowMs - 1000 - 6000)
    } finally {
      source.dispose()
    }
  })

  it('filters the bounded cache per symbol and keeps a fixed capacity', async () => {
    const nowMs = 1_000_000
    const source = createLiquidationMarketSource({
      webSocket: (url) => new FakeSocket(url),
      now: () => nowMs,
      capacity: 2,
      staleAfterMs: 5000,
    })
    try {
      await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' }) // trigger lazy connect
      const socket = FakeSocket.instances[0]
      expect(socket).toBeDefined()
      socket.open()
      socket.message([
        forceOrder({ s: 'ETHUSDT', S: 'BUY', p: '3000', z: '1', T: nowMs - 3000 }),
        forceOrder({ p: '64000', ap: '64000', z: '0.014', T: nowMs - 2000 }),
        forceOrder({ p: '64001', ap: '64001', z: '0.01', T: nowMs - 1000 }),
      ])
      const btc = await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' })
      // newest two BTC events retained; the ETH event was the oldest and got evicted by the bounded cache
      expect(btc.events).toHaveLength(2)
      expect(btc.events.map((event) => event.price)).toEqual([64001, 64000])
      expect(btc.status).toBe('LIVE')

      const eth = await source.fetchLiquidationEvents({ symbol: 'ETH-USDT' })
      expect(eth.events).toHaveLength(0)
      expect(eth.status).toBe('STALE')
    } finally {
      source.dispose()
    }
  })

  it('reconnects with a fresh socket after a close', async () => {
    vi.useFakeTimers()
    const source = createLiquidationMarketSource({
      webSocket: (url) => new FakeSocket(url),
      retryMs: 3000,
      now: () => 1_000_000,
    })
    try {
      await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' }) // trigger lazy connect
      const first = FakeSocket.instances[0]
      expect(first).toBeDefined()
      first.close()
      await vi.advanceTimersByTimeAsync(3000)
      expect(FakeSocket.instances.length).toBe(2)
      const second = FakeSocket.instances[1]
      second.open()
      second.message(forceOrder({ T: 999_000 }))
      const result = await source.fetchLiquidationEvents({ symbol: 'BTC-USDT' })
      expect(result.status).toBe('LIVE')
    } finally {
      source.dispose()
    }
  })
})

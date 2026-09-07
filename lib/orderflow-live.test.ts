import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ASHARE_TRADE_SOURCE,
  BINANCE_TRADE_SOURCE,
  BINANCE_TRADE_WS_URL,
  aggregateTradesToFootprintBars,
  summarizeRealOrderflow,
  summarizeRealTrades,
  createAshareTradeAdapter,
  createBinanceTradeAdapter,
  isAShareTradeSymbol,
  mapAshareTrades,
  parseAshareTradePayload,
  parseBinanceTradePayload,
} from './orderflow-live'
import { createRealL2Snapshot, parseTradeEventTime } from './orderflow-data'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function tdxTick(overrides: Record<string, unknown> = {}) {
  return {
    time: '09:30:01',
    price: 10.25,
    volume: 200,
    direction: 1,
    ...overrides,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('real orderflow payload adapters', () => {
  it('preserves provider epoch timestamps while retaining display time', () => {
    const epoch = Date.UTC(2026, 0, 2, 1, 30, 1)
    expect(parseTradeEventTime('09:30:01')).toBeUndefined()
    const ticks = parseAshareTradePayload({
      items: [tdxTick({ time: '2026-01-02T01:30:01.000Z', eventTime: epoch })],
    })
    expect(ticks[0]).toMatchObject({ time: '01:30:01', eventTime: epoch })
    expect(mapAshareTrades(ticks)[0]).toMatchObject({ time: '01:30:01', eventTime: epoch })
    expect(parseTradeEventTime(epoch)).toBe(epoch)
    expect(parseTradeEventTime(epoch / 1000)).toBe(epoch)
  })
  it('only accepts supported A-share codes and preserves source direction in side mapping', () => {
    expect(isAShareTradeSymbol('600519.SS')).toBe(true)
    expect(isAShareTradeSymbol('000001.SZ')).toBe(true)
    expect(isAShareTradeSymbol('BTC-USDT')).toBe(false)
    expect(parseAshareTradePayload({ items: [tdxTick(), tdxTick({ time: '09:30:02', direction: -1 }), tdxTick({ time: '09:30:03', direction: 0 })] })).toHaveLength(3)
    const prints = mapAshareTrades(parseAshareTradePayload({ items: [tdxTick(), tdxTick({ time: '09:30:02', direction: -1 }), tdxTick({ time: '09:30:03', direction: 0 })] }))
    expect(prints.map((print) => print.side)).toEqual(['sell', 'sell', 'buy'])
    expect(prints.map((print) => print.direction)).toEqual([0, -1, 1])
  })

  it('rejects malformed A-share rows instead of manufacturing a fixture trade', () => {
    expect(() => parseAshareTradePayload({ items: [tdxTick({ price: 0 })] })).toThrow('invalid A-share trade row')
    expect(() => parseAshareTradePayload({ items: [tdxTick({ direction: 2 })] })).toThrow('invalid A-share trade row')
    expect(() => parseAshareTradePayload({ items: [] })).not.toThrow()
    expect(() => parseAshareTradePayload({ items: 'not-an-array' })).toThrow('invalid A-share trade payload')
  })

  it('decodes Binance public trade direction and rejects symbol/payload mismatches', () => {
    const trade = parseBinanceTradePayload(JSON.stringify({ e: 'trade', s: 'BTCUSDT', t: 42, p: '60123.4', q: '0.02', T: 1_700_000_000_123, m: true }), 'BTC-USDT')
    expect(trade).toMatchObject({ symbol: 'BTCUSDT', tradeId: 42, price: 60123.4, quantity: 0.02, eventTime: 1_700_000_000_123, side: 'sell' })
    expect(() => parseBinanceTradePayload({ s: 'ETHUSDT', t: 42, p: '1', q: '1', T: 1, m: false }, 'BTC-USDT')).toThrow('invalid Binance trade payload')
    expect(() => parseBinanceTradePayload({ s: 'BTCUSDT', t: 42, p: '1', q: '1', T: 1 }, 'BTC-USDT')).toThrow('invalid Binance trade payload')
  })
  it('aggregates real prints into bounded one-minute footprint bars without synthetic rows', () => {
    const trades = mapAshareTrades(parseAshareTradePayload({
      items: [
        tdxTick({ time: '09:30:01', eventTime: Date.UTC(2026, 0, 2, 1, 30, 1), price: 10.25, volume: 200, direction: 1 }),
        tdxTick({ time: '09:30:20', eventTime: Date.UTC(2026, 0, 2, 1, 30, 20), price: 10.25, volume: 100, direction: -1 }),
        tdxTick({ time: '09:31:01', eventTime: Date.UTC(2026, 0, 2, 1, 31, 1), price: 10.27, volume: 300, direction: 1 }),
      ],
    }))
    const bars = aggregateTradesToFootprintBars(trades, 0.01, Date.UTC(2030, 0, 2, 9, 32), 48)
    expect(bars).toHaveLength(2)
    expect(bars[0]).toMatchObject({ open: 10.25, close: 10.25, totalVolume: 300, delta: 100, pocPrice: 10.25 })
    expect(bars[1]).toMatchObject({ open: 10.27, close: 10.27, totalVolume: 300, delta: 300 })
    // CERE-328：每档笔数 + 驻留（首末 eventTime 差）；bar 级笔数 = Σ
    expect(bars[0].levels[0]).toMatchObject({ price: 10.25, trades: 2, dwellMs: 19_000 })
    expect(bars[0].trades).toBe(2)
    expect(bars[1].levels[0]).toMatchObject({ trades: 1, dwellMs: 0 })
    expect(aggregateTradesToFootprintBars([], 0.01)).toEqual([])
    expect(summarizeRealTrades(trades)).toMatchObject({
      spread: null,
      bidImbalancePct: null,
      delta: 300,
      aggressorBuyPct: expect.closeTo(200 / 3, 8),
      poc: 10.27,
      vwap: expect.closeTo((10.25 * 300 + 10.27 * 300) / 600, 8),
    })
    expect(summarizeRealTrades([])).toBeNull()
  })
  it('combines real trade metrics with optional L2 without fixture fallback', () => {
    const firstEvent = Date.UTC(2026, 0, 2, 1, 30, 1)
    const latestEvent = Date.UTC(2026, 0, 2, 1, 30, 20)
    const trades = [
      { id: 2, time: '01:30:20', eventTime: latestEvent, price: 10.1, size: 100, side: 'buy' as const },
      { id: 1, time: '23:59:59', eventTime: firstEvent, price: 10.2, size: 50, side: 'sell' as const },
    ]
    const l2 = createRealL2Snapshot({
      bids: [[10, 300]],
      asks: [[10.2, 100]],
      timestamp: latestEvent + 500,
      provenance: 'Binance USDS-M public depth',
    })
    expect(summarizeRealOrderflow(trades, l2, BINANCE_TRADE_SOURCE)).toMatchObject({
      spread: 0.2,
      bidImbalancePct: 75,
      delta: 50,
      cvd: 50,
      poc: 10.1,
      vwap: (10.1 * 100 + 10.2 * 50) / 150,
      source: BINANCE_TRADE_SOURCE,
      provenance: 'REAL_TRADE_L2',
      timestamp: latestEvent + 500,
    })
    expect(summarizeRealOrderflow(trades, null, ASHARE_TRADE_SOURCE)).toMatchObject({
      spread: null,
      bidImbalancePct: null,
      source: ASHARE_TRADE_SOURCE,
      provenance: 'REAL_TRADE',
      timestamp: latestEvent,
    })
    expect(summarizeRealOrderflow([], l2, BINANCE_TRADE_SOURCE)).toBeNull()
  })
})

describe('A-share adapter status and no-fixture fallback', () => {
  it('reports LIVE for validated data, STALE for an empty source response, and ERROR for upstream failure', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: [tdxTick()] }))
      .mockResolvedValueOnce(jsonResponse({ items: [] }))
      .mockResolvedValueOnce(jsonResponse({ error: 'tdx unavailable' }, 502))
    const adapter = createAshareTradeAdapter({ fetchImpl: fetcher, pollMs: 1000, now: () => 123 })
    const unsubscribe = adapter.subscribe('600519.SS', () => {})
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(adapter.getSnapshot('600519.SS'), JSON.stringify(adapter.getSnapshot('600519.SS'))).toMatchObject({ status: 'LIVE' })
    expect(adapter.getSnapshot('600519.SS')).toMatchObject({ source: ASHARE_TRADE_SOURCE, status: 'LIVE', trades: [{ price: 10.25, size: 200 }] })

    await vi.advanceTimersByTimeAsync(1000)
    expect(adapter.getSnapshot('600519.SS').status).toBe('STALE')
    expect(adapter.getSnapshot('600519.SS').trades).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1000)
    expect(adapter.getSnapshot('600519.SS').status).toBe('ERROR')
    expect(adapter.getSnapshot('600519.SS').trades).toHaveLength(1)
    unsubscribe()
  })

  it('exposes an epoch event time when the provider supplies one', async () => {
    vi.useFakeTimers()
    const eventTime = Date.UTC(2026, 0, 2, 1, 30, 1)
    const fetcher = vi.fn().mockResolvedValue(
      jsonResponse({ items: [tdxTick({ time: '2026-01-02 01:30:01', eventTime })] }),
    )
    const adapter = createAshareTradeAdapter({ fetchImpl: fetcher, pollMs: 10_000, now: () => 123 })
    const unsubscribe = adapter.subscribe('600519.SS', () => {})
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(adapter.getSnapshot('600519.SS')).toMatchObject({
      status: 'LIVE',
      lastEventTime: eventTime,
      trades: [{ eventTime, time: '01:30:01' }],
    })
    unsubscribe()
  })
  it('reports UNSUPPORTED and never calls the network for non-A-share symbols', () => {
    const fetcher = vi.fn()
    const adapter = createAshareTradeAdapter({ fetchImpl: fetcher })
    expect(adapter.getSnapshot('AAPL')).toMatchObject({ status: 'UNSUPPORTED', source: null, trades: [] })
    const unsubscribe = adapter.subscribe('AAPL', () => {})
    expect(fetcher).not.toHaveBeenCalled()
    unsubscribe()
  })

  // CERE-383 回归：上游持续 502 时，旧实现按固定 pollMs 重试，把 dev server 打满。
  it('backs off exponentially while the upstream keeps failing and recovers the normal cadence after a success', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ error: 'tdx unavailable' }, 502))
    const adapter = createAshareTradeAdapter({
      fetchImpl: fetcher,
      pollMs: 1000,
      backoffMaxMs: 8000,
      random: () => 0,
      now: () => 123,
    })
    const unsubscribe = adapter.subscribe('600519.SS', () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(fetcher).toHaveBeenCalledTimes(1)

    // 第 1 次失败后等 1000ms，第 2 次后 2000ms，第 3 次后 4000ms —— 固定间隔实现会在这里多打好几次。
    await vi.advanceTimersByTimeAsync(999)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetcher).toHaveBeenCalledTimes(3)

    // 退避封顶：第 4 次失败后不会超过 backoffMaxMs。
    await vi.advanceTimersByTimeAsync(4000)
    expect(fetcher).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(8000)
    expect(fetcher).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(8000)
    expect(fetcher).toHaveBeenCalledTimes(6)

    expect(adapter.getSnapshot('600519.SS').status).toBe('ERROR')

    fetcher.mockResolvedValue(jsonResponse({ items: [tdxTick()] }))
    await vi.advanceTimersByTimeAsync(8000)
    await vi.advanceTimersByTimeAsync(0)
    expect(adapter.getSnapshot('600519.SS').status).toBe('LIVE')
    const afterRecovery = fetcher.mock.calls.length
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetcher).toHaveBeenCalledTimes(afterRecovery + 1)
    unsubscribe()
  })

  it('keeps the backoff across remounts so panel churn cannot restart the request storm', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ error: 'tdx unavailable' }, 502))
    const adapter = createAshareTradeAdapter({
      fetchImpl: fetcher,
      pollMs: 1000,
      backoffMaxMs: 8000,
      random: () => 0,
      now: () => 123,
    })
    const first = adapter.subscribe('600519.SS', () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    first()

    // 卸载再挂载十次：旧实现每次 subscribe 都立刻打一发，这里必须一发都不多。
    for (let i = 0; i < 10; i++) {
      const unsub = adapter.subscribe('600519.SS', () => {})
      unsub()
    }
    expect(fetcher).toHaveBeenCalledTimes(1)

    const last = adapter.subscribe('600519.SS', () => {})
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetcher).toHaveBeenCalledTimes(2)
    last()
  })
})

describe('Binance public trade adapter lifecycle', () => {
  it('connects to read-only @trade, emits LIVE, then STALE on silence without fixture data', async () => {
    vi.useFakeTimers()
    let socket: { onopen: (() => void) | null; onmessage: ((event: { data: unknown }) => void) | null; onerror: (() => void) | null; onclose: (() => void) | null; close: () => void }
    const createWebSocket = vi.fn((url: string) => {
      expect(url).toBe(`${BINANCE_TRADE_WS_URL}/btcusdt@trade`)
      socket = { onopen: null, onmessage: null, onerror: null, onclose: null, close: vi.fn() }
      return socket
    })
    const adapter = createBinanceTradeAdapter({ webSocket: createWebSocket, staleAfterMs: 1000, retryMs: 10_000, now: () => 10 })
    const unsubscribe = adapter.subscribe('BTC-USDT', () => {})
    expect(adapter.getSnapshot('BTC-USDT')).toMatchObject({ source: BINANCE_TRADE_SOURCE, status: 'STALE', trades: [] })
    socket!.onmessage!({ data: { e: 'trade', s: 'BTCUSDT', t: 7, p: '60123.4', q: '0.02', T: 1_700_000_000_123, m: false } })
    expect(adapter.getSnapshot('BTC-USDT')).toMatchObject({ status: 'LIVE', trades: [{ price: 60123.4, size: 0.02, side: 'buy', eventTime: 1_700_000_000_123 }], lastEventTime: 1_700_000_000_123 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(adapter.getSnapshot('BTC-USDT').status).toBe('STALE')
    unsubscribe()
    expect(socket!.close).toHaveBeenCalledOnce()
  })

  it('reports ERROR for malformed events and UNSUPPORTED without opening a socket', () => {
    let socket: { onopen: (() => void) | null; onmessage: ((event: { data: unknown }) => void) | null; onerror: (() => void) | null; onclose: (() => void) | null; close: () => void } | null = null
    const createWebSocket = vi.fn(() => {
      socket = { onopen: null, onmessage: null, onerror: null, onclose: null, close: vi.fn() }
      return socket
    })
    const adapter = createBinanceTradeAdapter({ webSocket: createWebSocket })
    const unsubscribe = adapter.subscribe('BTC-USDT', () => {})
    socket!.onmessage!({ data: { s: 'BTCUSDT', t: 42, p: '1', q: '1', T: 1 } })
    expect(adapter.getSnapshot('BTC-USDT')).toMatchObject({
      status: 'ERROR',
      trades: [],
      error: { code: 'INVALID_PAYLOAD' },
    })
    expect(adapter.getSnapshot('AAPL')).toMatchObject({ status: 'UNSUPPORTED', source: null, trades: [] })
    expect(createWebSocket).toHaveBeenCalledOnce()
    unsubscribe()
  })
})

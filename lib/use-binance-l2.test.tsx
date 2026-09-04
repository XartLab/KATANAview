// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BINANCE_L2_SOURCE,
  BINANCE_L2_STALE_AFTER_MS,
  normalizeBinanceSymbol,
  parseBinanceDepthPayload,
  type BinanceL2State,
  useBinanceL2,
} from './use-binance-l2'
import { BINANCE_DEPTH_REST_LIMIT } from './binance-depth'
import { setFeedLiveMode } from './kd-feed'
import { SourceStatusBar } from '@/components/terminal/source-status-bar'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true
class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  readonly url: string
  closeCalls = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  close(): void {
    this.closeCalls += 1
  }

  open(): void {
    this.onopen?.()
  }

  message(payload: unknown): void {
    this.onmessage?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) })
  }

  closeFromServer(): void {
    this.onclose?.()
  }
}

let container: HTMLDivElement
let root: Root
let latestState: BinanceL2State | null
let depthSnapshotResponse = new Response(JSON.stringify({
  lastUpdateId: 100,
  bids: [['100.0', '1.0']],
  asks: [['101.0', '1.0']],
  symbol: "BTCUSDT",
}), {
  status: 200,
  headers: { 'content-type': 'application/json' },
})
function Probe({ symbol, fullDepth = false }: { symbol: string; fullDepth?: boolean }) {
  const state = useBinanceL2(symbol, fullDepth ? { levels: BINANCE_DEPTH_REST_LIMIT, fullDepth: true } : 20)
  useEffect(() => {
    latestState = state
  }, [state])
  return <span data-testid="l2-status">{state.status}</span>
}

const quoteTicker = {
  symbol: 'BTCUSDT',
  lastPrice: '64000.10',
  priceChange: '-100.10',
  openPrice: '64100.20',
  highPrice: '65000.00',
  lowPrice: '63000.00',
  volume: '1234.5',
}

function publicQuoteResponse(): Response {
  return new Response(JSON.stringify(quoteTicker), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/binance-depth-snapshot')) return depthSnapshotResponse
    return publicQuoteResponse()
  }))
  depthSnapshotResponse = new Response(JSON.stringify({
    lastUpdateId: 100,
    bids: [['100.0', '1.0']],
    asks: [['101.0', '1.0']],
    symbol: 'BTCUSDT',
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
  FakeWebSocket.instances = []
  latestState = null
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Binance symbol normalization', () => {
  it('maps terminal BTC-USDT and Binance BTCUSDT to the same stream', () => {
    expect(normalizeBinanceSymbol('BTC-USDT')).toBe('btcusdt')
    expect(normalizeBinanceSymbol('BTCUSDT')).toBe('btcusdt')
    expect(normalizeBinanceSymbol(' btc-usdt ')).toBe('btcusdt')
  })

  it('rejects symbols outside the explicit USDT perpetual whitelist', () => {
    expect(normalizeBinanceSymbol('AAPL')).toBeNull()
    expect(normalizeBinanceSymbol('BTCUSD')).toBeNull()
  })
})

describe('Binance depth payload validation', () => {
  it('sorts valid levels best-first and preserves exchange event time', () => {
    const snapshot = parseBinanceDepthPayload({
      s: 'BTCUSDT',
      E: 123,
      b: [['99', '1'], ['101', '2']],
      a: [['103', '3'], ['102', '4']],
    }, 'BTC-USDT')
    expect(snapshot).toMatchObject({
      bids: [[101, 2], [99, 1]],
      asks: [[102, 4], [103, 3]],
      eventTime: 123,
      timestamp: 123,
      provenance: BINANCE_L2_SOURCE,
      bestBid: 101,
      bestAsk: 102,
      spread: 1,
      depthImbalancePct: expect.closeTo(3 / 10 * 100, 8),
      live: true,
    })
  })

  it('keeps missing exchange event time unknown instead of converting null to epoch zero', () => {
    const snapshot = parseBinanceDepthPayload({ b: [['100', '2']], a: [['101', '3']], E: null })
    expect(snapshot.eventTime).toBeNull()
    expect(snapshot.timestamp).toBeNull()
  })

  it('reads the update id from either lastUpdateId or u, tolerating absence', () => {
    expect(parseBinanceDepthPayload({ b: [['100', '2']], a: [['101', '3']], lastUpdateId: 55 }).updateId).toBe(55)
    expect(parseBinanceDepthPayload({ b: [['100', '2']], a: [['101', '3']], u: 66 }).updateId).toBe(66)
    expect(parseBinanceDepthPayload({ b: [['100', '2']], a: [['101', '3']], u: null }).updateId).toBeNull()
    expect(parseBinanceDepthPayload({ b: [['100', '2']], a: [['101', '3']] }).updateId).toBeNull()
    expect(() => parseBinanceDepthPayload({ b: [['100', '2']], a: [['101', '3']], u: 'x' })).toThrow(/update id is invalid/)
  })

  it('rejects malformed, missing, non-finite, and mismatched payloads', () => {
    expect(() => parseBinanceDepthPayload('{')).toThrow(/malformed JSON/)
    expect(() => parseBinanceDepthPayload({ b: [], s: 'BTCUSDT' })).toThrow(/bids and asks are required/)
    expect(() => parseBinanceDepthPayload({ b: [['NaN', '1']], a: [] })).toThrow(/non-finite/)
    expect(() => parseBinanceDepthPayload({ s: 'ETHUSDT', b: [], a: [] }, 'BTCUSDT')).toThrow(/symbol mismatch/)
  })
})

describe('Binance L2 connection lifecycle', () => {
  it('starts EMPTY, becomes LIVE only after a valid payload, and marks disconnect STALE', async () => {
    await act(async () => root.render(<Probe symbol="BTC-USDT" />))
    expect(latestState).toMatchObject({ status: 'EMPTY', reason: 'connecting', binanceSymbol: 'btcusdt' })
    const socket = FakeWebSocket.instances[0]
    expect(socket.url).toContain('/btcusdt@depth20@100ms')

    await act(async () => {
      socket.open()
      socket.message({ s: 'BTCUSDT', b: [['100', '2']], a: [['101', '3']] })
    })
    expect(latestState).toMatchObject({ status: 'LIVE', live: true, bids: [[100, 2]], asks: [[101, 3]] })
    const lastUpdated = latestState?.lastUpdated
    expect(lastUpdated).not.toBeNull()

    await act(async () => socket.closeFromServer())
    expect(latestState).toMatchObject({ status: 'STALE', live: false, reason: 'disconnected', lastUpdated })
  })

  it('retains only the real book after disconnect; no fixture snapshot is created', async () => {
    await act(async () => root.render(<Probe symbol="BTC-USDT" />))
    const socket = FakeWebSocket.instances[0]
    await act(async () => socket.message({ s: 'BTCUSDT', b: [['100', '2']], a: [['101', '3']] }))
    expect(latestState?.snapshot).toMatchObject({ bids: [[100, 2]], asks: [[101, 3]], provenance: BINANCE_L2_SOURCE })
    expect(latestState?.summary).toMatchObject({ bestBid: 100, bestAsk: 101, spread: 1, bidDepth: 2, askDepth: 3 })
    await act(async () => socket.closeFromServer())
    expect(latestState).toMatchObject({
      status: 'STALE',
      bids: [[100, 2]],
      asks: [[101, 3]],
    })
  })

  it('marks a live book STALE when no fresh payload arrives before the timeout', async () => {
    await act(async () => root.render(<Probe symbol="BTCUSDT" />))
    const socket = FakeWebSocket.instances[0]
    await act(async () => socket.message({ s: 'BTCUSDT', b: [['100', '2']], a: [['101', '3']] }))
    await act(async () => vi.advanceTimersByTime(BINANCE_L2_STALE_AFTER_MS))
    expect(latestState).toMatchObject({ status: 'STALE', live: false, reason: 'timeout' })
  })

  it('reports invalid payload ERROR and recovers to LIVE after reconnect', async () => {
    await act(async () => root.render(<Probe symbol="BTCUSDT" />))
    const first = FakeWebSocket.instances[0]
    await act(async () => first.message({ s: 'BTCUSDT', b: [['not-a-price', '1']], a: [] }))
    expect(latestState).toMatchObject({ status: 'ERROR', reason: 'invalid-payload' })

    await act(async () => first.closeFromServer())
    await act(async () => vi.advanceTimersByTime(3_000))
    const second = FakeWebSocket.instances[1]
    await act(async () => {
      second.open()
      second.message({ s: 'BTCUSDT', b: [['100', '2']], a: [['101', '3']] })
    })
    expect(latestState).toMatchObject({ status: 'LIVE', reason: 'connected' })
  })

  it('cleans up the socket and retry timer on unmount', async () => {
    await act(async () => root.render(<Probe symbol="BTC-USDT" />))
    const socket = FakeWebSocket.instances[0]
    await act(async () => root.unmount())
    expect(socket.closeCalls).toBe(1)
    await act(async () => vi.advanceTimersByTime(10_000))
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('drops stale, out-of-order, and duplicate depth frames by update id', async () => {
    await act(async () => root.render(<Probe symbol="BTC-USDT" />))
    const socket = FakeWebSocket.instances[0]
    await act(async () => socket.message({ s: 'BTCUSDT', u: 100, b: [['100', '2']], a: [['101', '3']] }))
    expect(latestState).toMatchObject({ status: 'LIVE', bids: [[100, 2]], asks: [[101, 3]] })
    const lastUpdated = latestState?.lastUpdated

    // older id → ignored entirely (book unchanged, stale timer not refreshed)
    await act(async () => socket.message({ s: 'BTCUSDT', u: 99, b: [['100', '9']], a: [['101', '9']] }))
    expect(latestState).toMatchObject({ bids: [[100, 2]], asks: [[101, 3]] })
    expect(latestState?.lastUpdated).toBe(lastUpdated)

    // duplicate id → also ignored
    await act(async () => socket.message({ s: 'BTCUSDT', u: 100, b: [['100', '7']], a: [['101', '8']] }))
    expect(latestState).toMatchObject({ bids: [[100, 2]], asks: [[101, 3]] })

    // newer id → applied
    await act(async () => socket.message({ s: 'BTCUSDT', u: 101, b: [['100', '5']], a: [['101', '6']] }))
    expect(latestState).toMatchObject({ bids: [[100, 5]], asks: [[101, 6]] })
  })

  it('reconnects with exponential backoff and jitter bounds', async () => {
    await act(async () => root.render(<Probe symbol="BTCUSDT" />))
    const first = FakeWebSocket.instances[0]
    await act(async () => first.open())
    await act(async () => first.message({ s: 'BTCUSDT', b: [['100', '2']], a: [['101', '3']] }))
    expect(latestState).toMatchObject({ status: 'LIVE' })

    // first retry: 1000ms base + 0–25% jitter → fires in [1000, 1250]
    await act(async () => first.closeFromServer())
    await act(async () => vi.advanceTimersByTime(999))
    expect(FakeWebSocket.instances).toHaveLength(1)
    await act(async () => vi.advanceTimersByTime(251)) // total 1250
    expect(FakeWebSocket.instances).toHaveLength(2)
    const second = FakeWebSocket.instances[1]
    expect(second.url).toContain('/btcusdt@depth20@100ms')

    // second retry doubles: 2000ms base + jitter → fires in [2000, 2500]
    await act(async () => second.closeFromServer())
    await act(async () => vi.advanceTimersByTime(1999))
    expect(FakeWebSocket.instances).toHaveLength(2)
    await act(async () => vi.advanceTimersByTime(501)) // total 2500
    expect(FakeWebSocket.instances).toHaveLength(3)
  })

  it('supports full-depth U/u/pu sync from REST snapshot', async () => {
    depthSnapshotResponse = new Response(JSON.stringify({
      lastUpdateId: 100,
      bids: [['100.0', '2.5']],
      asks: [['101.0', '1.5']],
      symbol: 'BTCUSDT',
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })

    await act(async () => root.render(<Probe symbol="BTC-USDT" fullDepth />))
    const socket = FakeWebSocket.instances[0]
    expect(socket.url).toContain('/btcusdt@depth@100ms')

    await act(async () => {
      socket.open()
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(latestState).toMatchObject({ status: 'LIVE', live: true })
    expect(latestState?.bids).toEqual([[100, 2.5]])
    expect(latestState?.asks).toEqual([[101, 1.5]])

    await act(async () => {
      socket.message({
        s: 'BTCUSDT',
        E: 1_700_000_000_100,
        U: 100,
        u: 110,
        pu: 100,
        b: [['100', '0'], ['99', '4.0']],
        a: [['101', '0'], ['102', '3.0']],
      })
    })
    expect(latestState?.bids).toEqual([[99, 4]])
    expect(latestState?.asks).toEqual([[102, 3]])

    await act(async () => {
      socket.message({
        s: 'BTCUSDT',
        E: 1_700_000_000_200,
        U: 111,
        u: 120,
        pu: 110,
        b: [['99', '6']],
        a: [['102', '2']],
      })
    })
    expect(latestState?.bids).toEqual([[99, 6]])
    expect(latestState?.asks).toEqual([[102, 2]])
  })
})

describe('SourceStatusBar Binance badge', () => {
  it('shows independent Binance quote status and real-L2 status with a quote price', async () => {
    await act(async () => root.render(<SourceStatusBar caseId="crypto" symbol="BTC-USDT" />))
    expect(container.textContent).toContain('SOURCE BINANCE USDS-M')
    expect(container.textContent).toContain('QUALITY EMPTY')
    expect(container.textContent).toContain('REAL L2 EMPTY')

    await act(async () => {
      await Promise.resolve()
    })
    expect(container.textContent).toContain('BINANCE QUOTE LIVE')
    expect(container.textContent).toContain('PRICE 64,000.10')
    expect(container.textContent).toContain('REAL L2 EMPTY')

    const socket = FakeWebSocket.instances[0]
    await act(async () => socket.message({ s: 'BTCUSDT', b: [['100', '2']], a: [['101', '3']] }))
    expect(container.textContent).toContain('QUALITY LIVE')
    expect(container.textContent).toContain('BINANCE QUOTE LIVE')
    expect(container.textContent).toContain('REAL L2 LIVE')
    expect(container.textContent).not.toContain('SIM · FIXTURE')
  })

  it('shows quote ERROR without replacing the quote with fixture data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
    await act(async () => root.render(<SourceStatusBar caseId="crypto" symbol="BTC-USDT" />))
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.textContent).toContain('BINANCE QUOTE ERROR')
    expect(container.textContent).toContain('PRICE —')
    expect(container.textContent).toContain('REAL L2 EMPTY')
  })

  it('shows UNSUPPORTED for an unallowlisted USDT symbol without fixture fallback', async () => {
    await act(async () => root.render(<SourceStatusBar caseId="crypto" symbol="UNKNOWN-USDT" />))
    expect(container.textContent).toContain('BINANCE QUOTE UNSUPPORTED')
    expect(container.textContent).toContain('REAL L2 UNSUPPORTED')
    expect(container.textContent).toContain('PRICE —')
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
  })
})
 
describe('SourceStatusBar A-share provenance', () => {
  it('shows live A-share quote scope separately from fixture kd-feed lanes', async () => {
    setFeedLiveMode(true, 'LIVE')
    try {
      await act(async () => root.render(<SourceStatusBar caseId="cn" symbol="600519.SS" />))
      expect(container.textContent).toContain('SOURCE A-SHARE LIVE')
      expect(container.textContent).toContain('LANES PARTIAL · QUOTE LIVE / FIXTURE LANES')
      expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    } finally {
      setFeedLiveMode(false, 'FIXTURE')
    }
  })
})

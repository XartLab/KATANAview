// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LIQUIDATION_POLL_MS,
  parseLiquidationResponse,
  useLiquidationEvents,
  type LiquidationState,
  type UseLiquidationEventsOptions,
} from './use-liquidation-events'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let latestState: LiquidationState | null
let fetchMock: ReturnType<typeof vi.fn>

function Probe({ symbol, options }: { symbol: string; options?: UseLiquidationEventsOptions }) {
  const state = useLiquidationEvents(symbol, options)
  useEffect(() => {
    latestState = state
  }, [state])
  return createElement('span', { 'data-testid': 'liq-status' }, state.status)
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function liveBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'LIVE',
    symbol: 'BTC-USDT',
    source: 'binance-usds-m-force-order',
    fetchedAt: '2025-01-03T12:00:00.000Z',
    cursor: 'binance-usds-m-force-order:BTCUSDT:170',
    events: [
      { symbol: 'BTC-USDT', side: 'sell', price: 64000, qty: 0.014, notional: 896, time: 170 },
      { symbol: 'BTC-USDT', side: 'buy', price: 63999, qty: 0.02, notional: 1279.98, time: 160 },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock = vi.fn(async () => jsonResponse(liveBody()))
  vi.stubGlobal('fetch', fetchMock)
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

describe('parseLiquidationResponse', () => {
  it('validates a LIVE response with canonical events', () => {
    const parsed = parseLiquidationResponse(liveBody())
    expect(parsed).toMatchObject({
      status: 'LIVE',
      symbol: 'BTC-USDT',
      source: 'binance-usds-m-force-order',
    })
    expect(parsed?.events[0]).toEqual({ symbol: 'BTC-USDT', side: 'sell', price: 64000, qty: 0.014, notional: 896, time: 170 })
  })

  it('rejects malformed, non-finite, and unknown-status payloads', () => {
    expect(parseLiquidationResponse('nope')).toBeNull()
    expect(parseLiquidationResponse({ status: 'LIVE' })).toBeNull()
    expect(parseLiquidationResponse({ status: 'LIVE', events: [], symbol: 'BTC-USDT' })).toBeNull() // missing source
    expect(parseLiquidationResponse({ status: 'BOGUS', events: [], symbol: 'BTC-USDT', source: 'x' })).toBeNull()
    expect(parseLiquidationResponse({
      status: 'LIVE', events: [{ symbol: 'BTC-USDT', side: 'sell', price: -1, qty: 1, notional: 1, time: 1 }], symbol: 'BTC-USDT', source: 'x',
    })).toBeNull()
  })
})

describe('useLiquidationEvents', () => {
  it('starts EMPTY and becomes LIVE after the first poll returns events', async () => {
    let resolveFetch!: (value: Response) => void
    fetchMock = vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve }))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC-USDT' })))
    // the first poll is in flight — the store is still EMPTY
    expect(latestState).toMatchObject({ status: 'EMPTY', reason: 'connecting', live: false })

    await act(async () => {
      resolveFetch(jsonResponse(liveBody()))
      await Promise.resolve()
    })
    expect(latestState).toMatchObject({ status: 'LIVE', reason: 'connected', live: true })
    expect(latestState?.events).toHaveLength(2)
    expect(latestState?.lastEventTime).toBe(170)
    expect(latestState?.source).toBe('binance-usds-m-force-order')
  })

  it('polls our own endpoint with symbol/price/tick params and no cache', async () => {
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC-USDT', options: { price: 64000, tick: 0.5, limit: 50 } })))
    await act(async () => {
      await Promise.resolve()
    })
    const [input, init] = fetchMock.mock.calls[0]
    expect(String(input)).toContain('/api/aliquidation?')
    expect(String(input)).toContain('symbol=BTC-USDT')
    expect(String(input)).toContain('price=64000')
    expect(String(input)).toContain('tick=0.5')
    expect(String(input)).toContain('limit=50')
    expect(init?.cache).toBe('no-store')
  })

  it('marks STALE when the server reports an idle/empty response', async () => {
    fetchMock = vi.fn(async () => jsonResponse(liveBody({ status: 'STALE', events: [], error: { code: 'TIMEOUT', message: 'no recent liquidation events' } })))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC-USDT' })))
    await act(async () => {
      await Promise.resolve()
    })
    expect(latestState).toMatchObject({ status: 'STALE', live: false })
  })

  it('reports ERROR on HTTP failure without fabricating fixture data', async () => {
    fetchMock = vi.fn(async () => new Response('downstream', { status: 502 }))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC-USDT' })))
    await act(async () => {
      await Promise.resolve()
    })
    expect(latestState).toMatchObject({ status: 'ERROR', reason: 'http-error', live: false })
    expect(latestState?.events).toEqual([])
  })

  it('reports UNSUPPORTED when the server marks the symbol unsupported', async () => {
    fetchMock = vi.fn(async () => jsonResponse(liveBody({
      status: 'UNAVAILABLE', events: [], error: { code: 'UNSUPPORTED', message: 'unsupported' },
    })))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC-USDT' })))
    await act(async () => {
      await Promise.resolve()
    })
    expect(latestState).toMatchObject({ status: 'UNSUPPORTED', reason: 'unsupported-symbol', live: false })
  })

  it('keeps the explicit fixture source badge when the server is in fixture mode', async () => {
    fetchMock = vi.fn(async () => jsonResponse(liveBody({ source: 'fixture', cursor: 'fixture:BTC-USDT:170' })))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC-USDT' })))
    await act(async () => {
      await Promise.resolve()
    })
    expect(latestState).toMatchObject({ status: 'LIVE', source: 'fixture' })
  })

  it('re-polls after the poll interval and keeps the shared store', async () => {
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC-USDT' })))
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIQUIDATION_POLL_MS)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(latestState?.status).toBe('LIVE')
  })

  it('returns a stable UNSUPPORTED state for non-whitelisted symbols', async () => {
    await act(async () => root.render(createElement(Probe, { symbol: 'AAPL' })))
    expect(latestState).toMatchObject({ status: 'UNSUPPORTED', reason: 'unsupported-symbol' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

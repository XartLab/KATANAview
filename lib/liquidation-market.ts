/**
 * liquidation-market — server-side liquidation data source.
 *
 * Mirrors lib/alternative-data-market.ts: all Binance connections happen here,
 * on the server. The browser only ever talks to our own /api/aliquidation
 * endpoint (see app/api/aliquidation/route.ts). A supported symbol never falls
 * back to synthetic fixture data after an upstream failure — the route reports
 * STALE/UNAVAILABLE and the client keeps that explicit.
 *
 * The source subscribes to the public Binance USDS-M Futures `!forceOrder@arr`
 * combined stream and keeps a bounded ring cache of recent forceOrder
 * (liquidation) events. Pure parsing helpers are exported separately so they
 * can be unit-tested against real Binance payloads.
 */

import { hashSeed, mulberry32 } from './market-data'
import { normalizeCryptoSymbol, toBinanceSymbol } from './market-data-real-sources'

export const LIQUIDATION_SOURCE = 'binance-usds-m-force-order' as const
export const LIQUIDATION_WS_URL = 'wss://fstream.binance.com/stream?streams=!forceOrder@arr' as const

export type LiquidationSide = 'buy' | 'sell'

export type LiquidationEvent = {
  /** Canonical KATANAview code, e.g. 'BTC-USDT'. */
  symbol: string
  /** 'buy' = a SHORT position was forced out (buy-to-close); 'sell' = a LONG was forced out. */
  side: LiquidationSide
  /** Fill (average) price in quote asset. */
  price: number
  /** Filled quantity in base asset. */
  qty: number
  /** price × qty — the intensity input for the heatmap. */
  notional: number
  /** Event time (ms epoch). */
  time: number
}

export type LiquidationStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE'

export type LiquidationErrorCode =
  | 'UNSUPPORTED'
  | 'WEBSOCKET_UNAVAILABLE'
  | 'SOCKET_ERROR'
  | 'INVALID_PAYLOAD'
  | 'TIMEOUT'

export type LiquidationError = {
  code: LiquidationErrorCode
  message: string
}

export type LiquidationResult = {
  events: LiquidationEvent[]
  symbol: string
  status: LiquidationStatus
  fetchedAt: string
  source: string
  cursor: string
  error?: LiquidationError
}

function numberValue(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * Strictly decode one Binance USDS-M `forceOrder` envelope into a canonical
 * LiquidationEvent. Throws on malformed fields, a side that is not BUY/SELL,
 * a non-whitelisted symbol, or (when supplied) a symbol mismatch.
 *
 * `expectedSymbol` accepts 'BTC-USDT', 'BTCUSDT' or 'btcusdt'.
 */
export function parseForceOrderPayload(raw: unknown, expectedSymbol?: string): LiquidationEvent {
  let payload: unknown = raw
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch {
      throw new Error('invalid force order payload: malformed JSON')
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('invalid force order payload: expected an object')
  }
  const body = payload as Record<string, unknown>
  const o = body.o
  if (!o || typeof o !== 'object' || Array.isArray(o)) {
    throw new Error('invalid force order payload: missing order')
  }
  const order = o as Record<string, unknown>
  const exchangeSymbol = typeof order.s === 'string' ? order.s.toUpperCase() : ''
  if (!exchangeSymbol) throw new Error('invalid force order payload: missing symbol')
  if (expectedSymbol) {
    const expected = toBinanceSymbol(expectedSymbol)
    if (!expected || exchangeSymbol !== expected) {
      throw new Error('invalid force order payload: symbol mismatch')
    }
  }
  const canonical = normalizeCryptoSymbol(exchangeSymbol)
  if (!canonical) throw new Error(`unsupported liquidation symbol: ${exchangeSymbol}`)

  const exchangeSide = order.S
  if (exchangeSide !== 'SELL' && exchangeSide !== 'BUY') {
    throw new Error('invalid force order payload: invalid side')
  }
  const side: LiquidationSide = exchangeSide === 'SELL' ? 'sell' : 'buy'

  const price = numberValue(order.ap ?? order.p)
  if (price === null || price <= 0) throw new Error('invalid force order payload: invalid price')
  const qty = numberValue(order.z ?? order.q ?? order.l)
  if (qty === null || qty <= 0) throw new Error('invalid force order payload: invalid quantity')
  const time = numberValue(order.T ?? order.E ?? body.E)
  if (time === null || time < 0) throw new Error('invalid force order payload: invalid time')

  return { symbol: canonical, side, price, qty, notional: price * qty, time }
}

/**
 * Decode a `forceOrder` message that may be a single envelope, an array
 * envelope (`!forceOrder@arr`), or a combined-stream wrapper
 * `{ stream, data: [...] }`. Invalid rows (malformed, non-whitelisted symbols)
 * are skipped so one bad event never drops the whole batch.
 *
 * Returns events newest-first.
 */
export function parseForceOrderBatch(raw: unknown, expectedSymbol?: string): LiquidationEvent[] {
  let payload: unknown = raw
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch {
      return []
    }
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const wrapper = payload as Record<string, unknown>
    if (wrapper.data !== undefined) payload = wrapper.data
  }
  let items: unknown[]
  if (Array.isArray(payload)) {
    items = payload
  } else if (payload && typeof payload === 'object') {
    items = [payload]
  } else {
    return []
  }
  const events: LiquidationEvent[] = []
  for (const item of items) {
    try {
      events.push(parseForceOrderPayload(item, expectedSymbol))
    } catch {
      // skip invalid/unsupported row
    }
  }
  return events.reverse()
}

function inferTick(price: number): number {
  if (price > 10000) return 0.5
  if (price > 1000) return 0.1
  if (price > 100) return 0.01
  if (price > 10) return 0.001
  return 0.0001
}

/**
 * Deterministic fixture generator: same (symbol, price, tick) always produces
 * the same event prices/sides/quantities; times spread backward from `now`.
 * Only used when the server provider is explicitly configured to fixture mode.
 */
export function seedLiquidations(
  symbol: string,
  price: number,
  tick: number,
  now = Date.now(),
  count = 12,
): LiquidationEvent[] {
  const safePrice = Number.isFinite(price) && price > 0 ? price : 100
  const safeTick = Number.isFinite(tick) && tick > 0 ? tick : inferTick(safePrice)
  const n = Math.max(1, Math.min(100, Math.floor(count)))
  const rng = mulberry32(hashSeed(`${symbol.trim().toUpperCase()}|${safePrice}|${safeTick}`))
  const events: LiquidationEvent[] = []
  const spanMs = Math.max(1000, n * 600)
  for (let i = 0; i < n; i += 1) {
    const offsetTicks = Math.round((rng() - 0.5) * 24)
    const eventPrice = Math.max(safeTick, Math.round((safePrice + offsetTicks * safeTick) / safeTick) * safeTick)
    const side: LiquidationSide = rng() < 0.5 ? 'buy' : 'sell'
    const qty = Math.round((2 + rng() * 18) * 100) / 100
    const time = now - Math.floor(((n - i) / n) * spanMs)
    events.push({ symbol: symbol.trim().toUpperCase(), side, price: eventPrice, qty, notional: Math.round(eventPrice * qty * 100) / 100, time })
  }
  return events.reverse()
}

// ─── Live source (server-side singleton, bounded cache) ──────────────────────

export type LiquidationSocket = {
  onopen: (() => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: (() => void) | null
  onclose: (() => void) | null
  close(): void
}

export type LiquidationSocketFactory = (url: string) => LiquidationSocket

export type LiquidationMarketSourceOptions = {
  webSocket?: LiquidationSocketFactory
  endpoint?: string
  /** Bounded event cache capacity — no unbounded accumulation. */
  capacity?: number
  staleAfterMs?: number
  retryMs?: number
  now?: () => number
}

export type LiquidationMarketSource = {
  fetchLiquidationEvents: (input: { symbol: string; limit?: number }) => Promise<LiquidationResult>
  dispose: () => void
}

function clampMs(value: number): number {
  return Math.max(250, Math.floor(value))
}

export function createLiquidationMarketSource(options: LiquidationMarketSourceOptions = {}): LiquidationMarketSource {
  const createWebSocket =
    options.webSocket ??
    ((url: string): LiquidationSocket => {
      if (typeof WebSocket === 'undefined') throw new Error('WebSocket is unavailable in this runtime')
      return new WebSocket(url) as unknown as LiquidationSocket
    })
  const endpoint = options.endpoint ?? LIQUIDATION_WS_URL
  const capacity = Math.max(1, Math.floor(options.capacity ?? 300))
  const staleAfterMs = clampMs(options.staleAfterMs ?? 5_000)
  const retryMs = clampMs(options.retryMs ?? 3_000)
  const now = options.now ?? Date.now

  let ws: LiquidationSocket | null = null
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let connecting = false
  let destroyed = false
  let everConnected = false
  // Newest-first bounded ring cache.
  let events: LiquidationEvent[] = []

  function socketAvailable(): boolean {
    return Boolean(options.webSocket || typeof WebSocket !== 'undefined')
  }

  function append(batch: LiquidationEvent[]): void {
    if (batch.length === 0) return
    const next = [...batch, ...events]
    if (next.length > capacity) next.length = capacity
    events = next
  }

  function scheduleRetry(): void {
    if (destroyed || retryTimer !== undefined) return
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      connect()
    }, retryMs)
  }

  function connect(): void {
    if (destroyed || ws !== null || connecting) return
    if (!socketAvailable()) return
    connecting = true
    let socket: LiquidationSocket
    try {
      socket = createWebSocket(endpoint)
    } catch {
      connecting = false
      scheduleRetry()
      return
    }
    ws = socket
    socket.onopen = () => {
      if (destroyed || ws !== socket) return
      connecting = false
      everConnected = true
    }
    socket.onmessage = (event) => {
      if (destroyed || ws !== socket) return
      let batch: LiquidationEvent[] = []
      try {
        batch = parseForceOrderBatch(event.data)
      } catch {
        batch = []
      }
      append(batch)
    }
    socket.onerror = () => {
      if (destroyed || ws !== socket) return
      try {
        socket.close()
      } catch {
        // ignore
      }
    }
    socket.onclose = () => {
      if (destroyed || ws !== socket) return
      ws = null
      connecting = false
      scheduleRetry()
    }
  }

  function unavailableResult(symbol: string, error: LiquidationError): LiquidationResult {
    return {
      events: [],
      symbol,
      status: 'UNAVAILABLE',
      fetchedAt: new Date(now()).toISOString(),
      source: LIQUIDATION_SOURCE,
      cursor: `${LIQUIDATION_SOURCE}:${symbol}:0`,
      error,
    }
  }

  async function fetchLiquidationEvents(input: { symbol: string; limit?: number }): Promise<LiquidationResult> {
    const requested = input.symbol.trim().toUpperCase()
    const canonical = normalizeCryptoSymbol(input.symbol)
    if (!canonical) {
      return unavailableResult(requested, { code: 'UNSUPPORTED', message: `unsupported liquidation symbol: ${requested}` })
    }
    const exchangeSymbol = toBinanceSymbol(canonical)!
    if (!socketAvailable()) {
      return unavailableResult(canonical, { code: 'WEBSOCKET_UNAVAILABLE', message: 'WebSocket is unavailable in this runtime' })
    }
    connect()

    const limit = Math.max(1, Math.min(500, Math.floor(input.limit ?? 100)))
    const filtered = events.filter((event) => event.symbol === canonical).slice(0, limit)
    const at = now()
    const newest = filtered[0]
    const fresh = newest !== undefined && at - newest.time <= staleAfterMs
    const connected = ws !== null || everConnected
    const status: LiquidationStatus = fresh ? 'LIVE' : connected ? 'STALE' : 'UNAVAILABLE'
    const cursor = `${LIQUIDATION_SOURCE}:${exchangeSymbol}:${newest?.time ?? 0}`
    const result: LiquidationResult = {
      events: filtered,
      symbol: canonical,
      status,
      fetchedAt: new Date(at).toISOString(),
      source: LIQUIDATION_SOURCE,
      cursor,
    }
    if (status !== 'LIVE') {
      result.error = {
        code: status === 'STALE' ? 'TIMEOUT' : 'WEBSOCKET_UNAVAILABLE',
        message: status === 'STALE' ? 'no recent liquidation events' : 'liquidation stream is unavailable',
      }
    }
    return result
  }

  function dispose(): void {
    destroyed = true
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
    if (ws) {
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      try {
        ws.close()
      } catch {
        // ignore
      }
      ws = null
    }
  }

  return { fetchLiquidationEvents, dispose }
}

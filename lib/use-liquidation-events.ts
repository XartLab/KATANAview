/**
 * useLiquidationEvents — poll our own /api/aliquidation endpoint.
 *
 * The browser never connects to Binance. This hook only talks to the same-origin
 * server route, mirroring the use-binance-l2 LIVE/STALE/EMPTY/ERROR/UNSUPPORTED
 * contract. A supported symbol never silently falls back to fixture data: the
 * source is whatever the server reports (source === 'fixture' only when the
 * server provider is explicitly configured to fixture/offline).
 */
'use client'

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { normalizeCryptoSymbol } from './market-data-real-sources'
import type { LiquidationEvent, LiquidationStatus as ServerLiquidationStatus } from './liquidation-market'

export type { LiquidationEvent, LiquidationSide } from './liquidation-market'

export type LiquidationStatus = 'LIVE' | 'STALE' | 'EMPTY' | 'ERROR' | 'UNSUPPORTED'

export type LiquidationReason =
  | 'connecting'
  | 'connected'
  | 'idle'
  | 'disconnected'
  | 'timeout'
  | 'http-error'
  | 'invalid-payload'
  | 'network-error'
  | 'unsupported-symbol'
  | 'websocket-unavailable'
  | 'offline'
  | 'unavailable'

export type LiquidationState = {
  source: string | null
  symbol: string
  status: LiquidationStatus
  reason: LiquidationReason
  events: LiquidationEvent[]
  live: boolean
  lastUpdated: number | null
  lastEventTime: number | null
  error: string | null
  cursor: string | null
}

export type LiquidationResponse = {
  status: ServerLiquidationStatus
  events: LiquidationEvent[]
  symbol: string
  source: string
  cursor: string
  fetchedAt: string
  error?: { code: string; message: string }
}

export type UseLiquidationEventsOptions = {
  price?: number
  tick?: number
  limit?: number
  pollMs?: number
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export const LIQUIDATION_POLL_MS = 3_000
const MAX_EVENTS = 120

function numberField(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function parseEvent(item: unknown): LiquidationEvent | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const body = item as Record<string, unknown>
  if (body.side !== 'buy' && body.side !== 'sell') return null
  if (typeof body.symbol !== 'string' || !body.symbol) return null
  const price = numberField(body.price)
  const qty = numberField(body.qty)
  const notional = numberField(body.notional)
  const time = numberField(body.time)
  if (price === null || price <= 0 || qty === null || qty <= 0 || notional === null || notional <= 0 || time === null || time < 0) return null
  return { symbol: body.symbol, side: body.side, price, qty, notional, time }
}

/** Validate the /api/aliquidation response shape. Returns null on malformed input. */
export function parseLiquidationResponse(raw: unknown): LiquidationResponse | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>
  if (body.status !== 'LIVE' && body.status !== 'STALE' && body.status !== 'UNAVAILABLE') return null
  if (!Array.isArray(body.events)) return null
  const events: LiquidationEvent[] = []
  for (const item of body.events) {
    const event = parseEvent(item)
    if (!event) return null
    events.push(event)
  }
  if (typeof body.symbol !== 'string' || !body.symbol) return null
  if (typeof body.source !== 'string' || !body.source) return null
  const cursor = typeof body.cursor === 'string' ? body.cursor : ''
  const fetchedAt = typeof body.fetchedAt === 'string' ? body.fetchedAt : ''
  const error = body.error && typeof body.error === 'object' && !Array.isArray(body.error)
    ? (() => {
      const e = body.error as Record<string, unknown>
      return { code: typeof e.code === 'string' ? e.code : '', message: typeof e.message === 'string' ? e.message : '' }
    })()
    : undefined
  return { status: body.status, events, symbol: body.symbol, source: body.source, cursor, fetchedAt, error }
}

type LiquidationStore = {
  key: string
  state: LiquidationState
  listeners: Set<() => void>
  options: UseLiquidationEventsOptions
  fetchImpl: FetchLike
  pollMs: number
  timer: ReturnType<typeof setTimeout> | undefined
  inFlight: boolean
  started: boolean
  destroyed: boolean
}

const stores = new Map<string, LiquidationStore>()

function initialState(symbol: string): LiquidationState {
  return {
    source: null,
    symbol,
    status: 'EMPTY',
    reason: 'connecting',
    events: [],
    live: false,
    lastUpdated: null,
    lastEventTime: null,
    error: null,
    cursor: null,
  }
}

const unsupportedStates = new Map<string, LiquidationState>()

function unsupportedState(symbol: string): LiquidationState {
  const key = symbol.trim().toUpperCase()
  let state = unsupportedStates.get(key)
  if (!state) {
    state = { ...initialState(key), status: 'UNSUPPORTED', reason: 'unsupported-symbol', error: `unsupported liquidation symbol: ${key}` }
    unsupportedStates.set(key, state)
  }
  return state
}

const defaultFetch: FetchLike = (input, init) => fetch(input, init)

function getStore(key: string): LiquidationStore {
  let store = stores.get(key)
  if (!store) {
    store = {
      key,
      state: initialState(key),
      listeners: new Set(),
      options: {},
      fetchImpl: defaultFetch,
      pollMs: LIQUIDATION_POLL_MS,
      timer: undefined,
      inFlight: false,
      started: false,
      destroyed: false,
    }
    stores.set(key, store)
  }
  return store
}

function notify(store: LiquidationStore): void {
  for (const listener of store.listeners) listener()
}

function updateState(store: LiquidationStore, patch: Partial<LiquidationState>): void {
  store.state = { ...store.state, ...patch }
  notify(store)
}

function destroy(store: LiquidationStore): void {
  store.destroyed = true
  if (store.timer !== undefined) {
    clearTimeout(store.timer)
    store.timer = undefined
  }
}

function schedulePoll(store: LiquidationStore): void {
  if (store.destroyed || store.inFlight || store.timer !== undefined) return
  store.timer = setTimeout(() => {
    store.timer = undefined
    void poll(store)
  }, store.pollMs)
}

async function poll(store: LiquidationStore): Promise<void> {
  if (store.destroyed || store.inFlight) return
  store.inFlight = true
  const { price, tick, limit } = store.options
  const params = new URLSearchParams({ symbol: store.key })
  if (typeof price === 'number' && Number.isFinite(price) && price > 0) params.set('price', String(price))
  if (typeof tick === 'number' && Number.isFinite(tick) && tick > 0) params.set('tick', String(tick))
  if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) params.set('limit', String(Math.max(1, Math.floor(limit))))
  try {
    const response = await store.fetchImpl(`/api/aliquidation?${params.toString()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
    if (store.destroyed) return
    if (!response.ok) {
      updateState(store, {
        status: 'ERROR',
        reason: 'http-error',
        live: false,
        error: `liquidation request failed (HTTP ${response.status})`,
      })
      return
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      updateState(store, { status: 'ERROR', reason: 'invalid-payload', live: false, error: 'liquidation provider returned invalid JSON' })
      return
    }
    const parsed = parseLiquidationResponse(body)
    if (!parsed) {
      updateState(store, { status: 'ERROR', reason: 'invalid-payload', live: false, error: 'liquidation provider returned an invalid payload' })
      return
    }
    const at = Date.now()
    const events = parsed.events.slice(0, MAX_EVENTS)
    const newest = events[0]

    if (parsed.status === 'UNAVAILABLE') {
      const code = parsed.error?.code
      if (code === 'UNSUPPORTED') {
        updateState(store, {
          status: 'UNSUPPORTED',
          reason: 'unsupported-symbol',
          live: false,
          error: parsed.error?.message ?? null,
          source: parsed.source,
          cursor: parsed.cursor,
          lastUpdated: at,
        })
      } else if (code === 'WEBSOCKET_UNAVAILABLE') {
        updateState(store, {
          status: 'ERROR',
          reason: 'websocket-unavailable',
          live: false,
          error: parsed.error?.message ?? null,
          source: parsed.source,
          cursor: parsed.cursor,
          lastUpdated: at,
        })
      } else if (parsed.source === 'offline') {
        updateState(store, {
          status: 'STALE',
          reason: 'offline',
          live: false,
          error: parsed.error?.message ?? null,
          source: parsed.source,
          cursor: parsed.cursor,
          lastUpdated: at,
        })
      } else {
        updateState(store, {
          status: 'STALE',
          reason: 'unavailable',
          live: false,
          error: parsed.error?.message ?? null,
          source: parsed.source,
          cursor: parsed.cursor,
          lastUpdated: at,
        })
      }
      return
    }

    if (parsed.status === 'STALE' || events.length === 0) {
      updateState(store, {
        status: 'STALE',
        reason: parsed.status === 'STALE' ? 'disconnected' : 'idle',
        live: false,
        error: parsed.error?.message ?? null,
        source: parsed.source,
        cursor: parsed.cursor,
        lastUpdated: at,
      })
      return
    }

    updateState(store, {
      status: 'LIVE',
      reason: 'connected',
      live: true,
      events,
      lastUpdated: at,
      lastEventTime: newest?.time ?? store.state.lastEventTime,
      source: parsed.source,
      cursor: parsed.cursor,
      error: null,
    })
  } catch (error) {
    if (!store.destroyed) {
      updateState(store, {
        status: 'ERROR',
        reason: 'network-error',
        live: false,
        error: error instanceof Error ? error.message : 'liquidation request failed',
      })
    }
  } finally {
    store.inFlight = false
    schedulePoll(store)
  }
}

/**
 * Poll /api/aliquidation for a symbol. The returned state is shared per symbol
 * so multiple liquidation panels for the same instrument use one poll loop.
 */
export function useLiquidationEvents(symbol: string, options: UseLiquidationEventsOptions = {}): LiquidationState {
  const canonical = normalizeCryptoSymbol(symbol)
  const optionsRef = useRef(options)
  useEffect(() => {
    optionsRef.current = options
    if (canonical) getStore(canonical).options = { ...options }
  }, [canonical, options])

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!canonical) return () => {}
      const store = getStore(canonical)
      store.options = { ...optionsRef.current }
      store.listeners.add(listener)
      if (!store.started) {
        store.started = true
        store.destroyed = false
        void poll(store)
      }
      listener()
      return () => {
        store.listeners.delete(listener)
        if (store.listeners.size === 0) {
          destroy(store)
          stores.delete(store.key)
        }
      }
    },
    [canonical],
  )

  const getSnapshot = useCallback(
    () => (canonical ? getStore(canonical).state : unsupportedState(symbol)),
    [canonical, symbol],
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

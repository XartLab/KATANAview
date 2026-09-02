/**
 * useBinanceL2 — Binance USDS-M Futures public, read-only partial book depth.
 *
 * This module deliberately has no account, order, or API-key path. A valid
 * depth payload is the only thing that can produce LIVE. Disconnects,
 * timeouts, and malformed payloads stay visible to consumers instead of
 * silently switching to fixture data.
 */
'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { createRealL2Snapshot, summarizeRealL2, type RealL2Summary, type RealL2Snapshot } from './orderflow-data'
import { toBinanceSymbol } from './market-data-real-sources'

/** Reuses the quote lane's allowlisted normalizer for lowercase stream paths. */
export function normalizeBinanceSymbol(symbol: string): string | null {
  return toBinanceSymbol(symbol)?.toLowerCase() ?? null
}
export const BINANCE_L2_SOURCE = 'Binance USDS-M Futures'
export const BINANCE_L2_STALE_AFTER_MS = 5_000

/** Exponential backoff for socket reconnect: base → ×2 per attempt, capped, +0–25% jitter. */
const RETRY_BASE_MS = 1_000
const RETRY_MAX_MS = 30_000
const RETRY_FACTOR = 2
const RETRY_JITTER = 0.25

export type L2Status = 'LIVE' | 'STALE' | 'EMPTY' | 'ERROR' | 'UNSUPPORTED'
export type L2Reason =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'timeout'
  | 'invalid-payload'
  | 'socket-error'
  | 'unsupported-symbol'
  | 'websocket-unavailable'
export type L2Snapshot = RealL2Snapshot & {
  live: true
  /** Kept as a compatibility alias for existing consumers. */
  eventTime: number | null
  /**
   * Exchange update id (`lastUpdateId` on spot-style partial snapshots, `u` on
   * futures diff-style envelopes), used to drop stale/out-of-order frames.
   * `null` when the payload carries none (monotonicity guard becomes a no-op).
   */
  updateId: number | null
}

export type BinanceL2State = {
  source: typeof BINANCE_L2_SOURCE
  symbol: string
  binanceSymbol: string | null
  status: L2Status
  reason: L2Reason
  bids: [number, number][]
  asks: [number, number][]
  live: boolean
  lastUpdated: number | null
  eventTime: number | null
  snapshot: L2Snapshot | null
  summary: RealL2Summary | null
  error: string | null
}


function canonicalSymbol(symbol: string, binanceSymbol: string | null): string {
  return binanceSymbol ? binanceSymbol.toUpperCase() : symbol.trim().toUpperCase()
}

function makeState(symbol: string, binanceSymbol: string | null): BinanceL2State {
  return {
    source: BINANCE_L2_SOURCE,
    symbol: canonicalSymbol(symbol, binanceSymbol),
    binanceSymbol,
    status: binanceSymbol ? 'EMPTY' : 'UNSUPPORTED',
    reason: binanceSymbol ? 'connecting' : 'unsupported-symbol',
    bids: [],
    asks: [],
    live: false,
    lastUpdated: null,
    eventTime: null,
    snapshot: null,
    summary: null,
    error: null,
  }
}

function parseLevelSide(raw: unknown, side: 'bids' | 'asks', maxLevels: number): [number, number][] {
  if (!Array.isArray(raw)) throw new Error(`Invalid Binance depth payload: ${side} must be an array`)

  const levels: [number, number][] = []
  for (const level of raw) {
    if (!Array.isArray(level) || level.length < 2) {
      throw new Error(`Invalid Binance depth payload: ${side} level must be [price, quantity]`)
    }
    const price = typeof level[0] === 'number' || typeof level[0] === 'string' ? Number(level[0]) : NaN
    const quantity = typeof level[1] === 'number' || typeof level[1] === 'string' ? Number(level[1]) : NaN
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity < 0) {
      throw new Error(`Invalid Binance depth payload: ${side} level contains a non-finite value`)
    }
    levels.push([price, quantity])
  }

  levels.sort((a, b) => side === 'bids' ? b[0] - a[0] : a[0] - b[0])
  return levels.slice(0, maxLevels)
}

/**
 * Decode and validate one Binance partial-book depth payload.
 *
 * `expectedSymbol` is optional for callers that only need parsing. It may be
 * supplied as `BTC-USDT`, `BTCUSDT`, or `btcusdt`. For convenience, the
 * second argument may also be the level limit.
 */
export function parseBinanceDepthPayload(
  raw: unknown,
  expectedSymbolOrLevels?: string | number,
  levels = 20,
): L2Snapshot {
  const expectedSymbol = typeof expectedSymbolOrLevels === 'string' ? normalizeBinanceSymbol(expectedSymbolOrLevels) : null
  const maxLevels = Math.max(1, Math.floor(typeof expectedSymbolOrLevels === 'number' ? expectedSymbolOrLevels : levels))

  let payload: unknown = raw
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload) as unknown
    } catch {
      throw new Error('Invalid Binance depth payload: malformed JSON')
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid Binance depth payload: expected an object')
  }

  const msg = payload as {
    b?: unknown; a?: unknown; s?: unknown; E?: unknown
    lastUpdateId?: unknown; u?: unknown
  }
  if (msg.s !== undefined && (typeof msg.s !== 'string' || (expectedSymbol && msg.s.toLowerCase() !== expectedSymbol))) {
    throw new Error('Invalid Binance depth payload: symbol mismatch')
  }
  if (!Array.isArray(msg.b) || !Array.isArray(msg.a)) {
    throw new Error('Invalid Binance depth payload: bids and asks are required')
  }
  const rawEventTime = msg.E
  const eventTime =
    rawEventTime === undefined || rawEventTime === null || (typeof rawEventTime === 'string' && rawEventTime.trim() === '')
      ? null
      : Number(rawEventTime)
  if (eventTime !== null && (!Number.isFinite(eventTime) || eventTime < 0)) {
    throw new Error('Invalid Binance depth payload: event time is invalid')
  }
  // Futures partial-book envelopes expose `u`; spot-style partial snapshots use
  // `lastUpdateId`. Accept either so the monotonicity guard works on both.
  const rawUpdateId = msg.lastUpdateId !== undefined ? msg.lastUpdateId : msg.u
  const updateId =
    rawUpdateId === undefined || rawUpdateId === null || (typeof rawUpdateId === 'string' && rawUpdateId.trim() === '')
      ? null
      : Number(rawUpdateId)
  if (updateId !== null && (!Number.isFinite(updateId) || updateId < 0)) {
    throw new Error('Invalid Binance depth payload: update id is invalid')
  }
  const snapshot = createRealL2Snapshot({
    bids: parseLevelSide(msg.b, 'bids', maxLevels),
    asks: parseLevelSide(msg.a, 'asks', maxLevels),
    timestamp: eventTime,
    provenance: BINANCE_L2_SOURCE,
  })
  return { ...snapshot, live: true, eventTime, updateId }
}

export function formatBinanceLastUpdated(timestamp: number | null): string {
  return timestamp === null ? '—' : new Date(timestamp).toISOString()
}

type L2Store = {
  symbol: string
  levels: number
  state: BinanceL2State
  listeners: Set<() => void>
  ws: WebSocket | null
  retryTimer: ReturnType<typeof setTimeout> | undefined
  staleTimer: ReturnType<typeof setTimeout> | undefined
  started: boolean
  destroyed: boolean
  /** Highest exchange update id applied; stale/out-of-order frames are dropped. */
  lastUpdateId: number | null
  /** Consecutive reconnect attempts since the last successful open (for backoff). */
  retryAttempt: number
}

const stores = new Map<string, L2Store>()
const unsupportedStates = new Map<string, BinanceL2State>()

function storeKey(symbol: string, levels: number): string {
  return `${symbol}:${levels}`
}

function notify(store: L2Store): void {
  for (const listener of store.listeners) listener()
}

function updateState(store: L2Store, patch: Partial<BinanceL2State>): void {
  store.state = { ...store.state, ...patch }
  notify(store)
}

function clearStoreTimers(store: L2Store): void {
  clearTimeout(store.retryTimer)
  clearTimeout(store.staleTimer)
  store.retryTimer = undefined
  store.staleTimer = undefined
}

function armStaleTimer(store: L2Store, updatedAt: number): void {
  clearTimeout(store.staleTimer)
  store.staleTimer = setTimeout(() => {
    store.staleTimer = undefined
    if (store.destroyed || store.state.lastUpdated !== updatedAt) return
    updateState(store, {
      status: 'STALE',
      live: false,
      reason: 'timeout',
      error: null,
    })
  }, BINANCE_L2_STALE_AFTER_MS)
}

function scheduleRetry(store: L2Store): void {
  if (store.destroyed || store.retryTimer !== undefined) return
  const attempt = store.retryAttempt
  const capped = Math.min(RETRY_BASE_MS * RETRY_FACTOR ** attempt, RETRY_MAX_MS)
  // 0–25% jitter spreads reconnect storms from a shared outage.
  const delay = capped + Math.floor(Math.random() * capped * RETRY_JITTER)
  store.retryAttempt = attempt + 1
  store.retryTimer = setTimeout(() => {
    store.retryTimer = undefined
    connect(store)
  }, delay)
}

function connect(store: L2Store): void {
  if (store.destroyed || store.ws !== null) return
  if (typeof WebSocket === 'undefined') {
    updateState(store, {
      status: 'ERROR',
      live: false,
      reason: 'websocket-unavailable',
      error: 'WebSocket is unavailable in this runtime',
    })
    return
  }

  const url = `wss://fstream.binance.com/ws/${store.symbol}@depth${store.levels}@100ms`
  let ws: WebSocket
  try {
    ws = new WebSocket(url)
  } catch {
    updateState(store, {
      status: 'ERROR',
      live: false,
      reason: 'socket-error',
      error: 'Unable to open Binance depth stream',
    })
    scheduleRetry(store)
    return
  }

  store.ws = ws
  if (store.state.lastUpdated === null) {
    updateState(store, {
      status: 'EMPTY',
      live: false,
      reason: 'connecting',
      error: null,
    })
  }

  ws.onopen = () => {
    if (store.destroyed || store.ws !== ws) return
    // Fresh connection, fresh sequence window: reset the monotonicity baseline
    // so a lower first update id after an exchange restart can't deadlock us.
    store.lastUpdateId = null
    store.retryAttempt = 0
    updateState(store, { reason: 'connected', error: null })
  }
  ws.onmessage = (event) => {
    try {
      const snapshot = parseBinanceDepthPayload(event.data, store.symbol, store.levels)
      // Monotonicity guard: drop stale/duplicate/out-of-order frames (top-N
      // snapshots are self-consistent, so an older id is never a real update).
      // Do not refresh the stale timer for a frame we discard.
      if (snapshot.updateId !== null && store.lastUpdateId !== null && snapshot.updateId <= store.lastUpdateId) {
        return
      }
      if (snapshot.updateId !== null) store.lastUpdateId = snapshot.updateId
      const now = Date.now()
      updateState(store, {
        status: 'LIVE',
        live: true,
        reason: 'connected',
        bids: snapshot.bids,
        asks: snapshot.asks,
        lastUpdated: now,
        eventTime: snapshot.eventTime,
        snapshot,
        summary: summarizeRealL2(snapshot),
        error: null,
      })
      armStaleTimer(store, now)
    } catch (error) {
      clearTimeout(store.staleTimer)
      store.staleTimer = undefined
      updateState(store, {
        status: 'ERROR',
        live: false,
        reason: 'invalid-payload',
        error: error instanceof Error ? error.message : 'Invalid Binance depth payload',
      })
    }
  }
  ws.onerror = () => {
    if (store.destroyed || store.ws !== ws) return
    clearTimeout(store.staleTimer)
    store.staleTimer = undefined
    updateState(store, {
      status: 'ERROR',
      live: false,
      reason: 'socket-error',
      error: 'Binance depth stream socket error',
    })
    ws.close()
  }
  ws.onclose = () => {
    if (store.destroyed || store.ws !== ws) return
    store.ws = null
    clearTimeout(store.staleTimer)
    store.staleTimer = undefined
    if (store.state.status !== 'ERROR') {
      updateState(store, store.state.lastUpdated === null
        ? { status: 'EMPTY', live: false, reason: 'disconnected', error: null }
        : { status: 'STALE', live: false, reason: 'disconnected', error: null })
    }
    scheduleRetry(store)
  }
}

function getStore(symbol: string, levels: number): L2Store {
  const key = storeKey(symbol, levels)
  let store = stores.get(key)
  if (!store) {
    store = {
      symbol,
      levels,
      state: makeState(symbol, symbol),
      listeners: new Set(),
      ws: null,
      retryTimer: undefined,
      staleTimer: undefined,
      started: false,
      destroyed: false,
      lastUpdateId: null,
      retryAttempt: 0,
    }
    stores.set(key, store)
  }
  return store
}

function subscribeBinanceL2(symbol: string, levels: number, listener: () => void): () => void {
  const store = getStore(symbol, levels)
  store.listeners.add(listener)
  if (!store.started) {
    store.started = true
    store.destroyed = false
    connect(store)
  }
  listener()

  return () => {
    store.listeners.delete(listener)
    if (store.listeners.size > 0) return
    store.destroyed = true
    clearStoreTimers(store)
    if (store.ws) {
      store.ws.onopen = null
      store.ws.onmessage = null
      store.ws.onerror = null
      store.ws.onclose = null
      store.ws.close()
      store.ws = null
    }
    stores.delete(storeKey(symbol, levels))
  }
}

function getBinanceL2State(symbol: string, levels: number): BinanceL2State {
  return getStore(symbol, levels).state
}

function getUnsupportedState(symbol: string): BinanceL2State {
  const key = symbol.trim().toUpperCase()
  let state = unsupportedStates.get(key)
  if (!state) {
    state = makeState(symbol, null)
    unsupportedStates.set(key, state)
  }
  return state
}

/**
 * Subscribe to Binance L2 for a supported symbol. Exported for the source
 * status surface so heatmap and global status share one connection/store.
 */
export function subscribeBinanceL2State(
  symbol: string,
  levels: number,
  listener: () => void,
): () => void {
  const normalized = normalizeBinanceSymbol(symbol)
  return normalized ? subscribeBinanceL2(normalized, Math.max(1, Math.floor(levels)), listener) : () => {}
}

/**
 * React hook for the shared read-only Binance L2 store. Unsupported symbols
 * produce a stable EMPTY state; callers may explicitly choose fixture data for
 * those symbols, but a supported symbol never falls back implicitly.
 */
export function useBinanceL2(symbol: string, levels = 20): BinanceL2State {
  const normalized = normalizeBinanceSymbol(symbol)
  const safeLevels = Math.max(1, Math.floor(levels))
  const subscribe = useCallback(
    (listener: () => void) => normalized ? subscribeBinanceL2(normalized, safeLevels, listener) : () => {},
    [normalized, safeLevels],
  )
  const getSnapshot = useCallback(
    () => normalized ? getBinanceL2State(normalized, safeLevels) : getUnsupportedState(symbol),
    [normalized, safeLevels, symbol],
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

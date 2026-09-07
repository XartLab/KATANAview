'use client'

/**
 * Real orderflow adapters.
 *
 * A provider either emits validated source trades or emits no trades at all.
 * Consumers must render the status and must not use fixture data as a fallback.
 * A-share trades come from the local tdxcli-rs `/trade` HTTP proxy. Binance
 * trades come from the public USDS-M `@trade` WebSocket. Neither path has an
 * account, order, or API-key capability.
 */

import { useCallback, useSyncExternalStore } from 'react'
import { normalizeCryptoSymbol, toBinanceSymbol } from './market-data-real-sources'
import { parseTradeEventTime } from './orderflow-data'
import type { FootprintBar, FootprintLevel, RealL2Snapshot, TradePrint } from './orderflow-data'
import type { TdxTick } from './tdx-serve'

export const ASHARE_TRADE_SOURCE = 'tdxcli-rs trade' as const
export const BINANCE_TRADE_SOURCE = 'Binance USDS-M public trade' as const
export const BINANCE_TRADE_WS_URL = 'wss://fstream.binance.com/ws'

export type OrderflowStatus = 'LIVE' | 'STALE' | 'ERROR' | 'UNSUPPORTED'
export type OrderflowSource = typeof ASHARE_TRADE_SOURCE | typeof BINANCE_TRADE_SOURCE

export type OrderflowErrorCode =
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_PAYLOAD'
  | 'SOCKET_ERROR'
  | 'WEBSOCKET_UNAVAILABLE'

export type OrderflowError = {
  code: OrderflowErrorCode
  message: string
}

export type OrderflowTradeState = {
  source: OrderflowSource | null
  symbol: string
  status: OrderflowStatus
  trades: TradePrint[]
  lastUpdated: number | null
  lastEventTime: number | null
  error?: OrderflowError
}

export type OrderflowListener = () => void
export type OrderflowTradeAdapter = {
  subscribe(symbol: string, listener: OrderflowListener): () => void
  getSnapshot(symbol: string): OrderflowTradeState
}

const MAX_TRADES = 240
const A_SHARE_POLL_MS = 3_000
// 上游持续失败时的轮询间隔上限（CERE-383）。60s 下每个品种每分钟最多一次请求，
// 既保住"面板持续尝试恢复"，又不会把本地 dev server 打满。
const A_SHARE_BACKOFF_MAX_MS = 60_000
const BINANCE_RETRY_MS = 3_000
const STALE_AFTER_MS = 5_000
const ASHARE_RE = /^\d{6}\.(SS|SZ|BJ)$/i

function normalizedSymbol(symbol: string): string {
  return symbol.trim().toUpperCase()
}

export function isAShareTradeSymbol(symbol: string): boolean {
  return ASHARE_RE.test(symbol.trim())
}

function errorState(
  source: OrderflowSource,
  symbol: string,
  status: OrderflowStatus,
  trades: TradePrint[],
  lastUpdated: number | null,
  lastEventTime: number | null,
  error?: OrderflowError,
): OrderflowTradeState {
  return error
    ? { source, symbol, status, trades, lastUpdated, lastEventTime, error }
    : { source, symbol, status, trades, lastUpdated, lastEventTime }
}

const unsupportedStates = new Map<string, OrderflowTradeState>()

function unsupportedState(symbol: string): OrderflowTradeState {
  const key = normalizedSymbol(symbol)
  let state = unsupportedStates.get(key)
  if (!state) {
    state = {
      source: null,
      symbol: key,
      status: 'UNSUPPORTED',
      trades: [],
      lastUpdated: null,
      lastEventTime: null,
    }
    unsupportedStates.set(key, state)
  }

  return state
}

function numberValue(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function hhmmss(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  const match = text.match(/(\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/)
  return match?.[1] ?? null
}

function hashTrade(parts: readonly (string | number)[]): number {
  const input = parts.join('|')
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function normalizedDirection(value: unknown): -1 | 0 | 1 | null {
  const direction = numberValue(value)
  if (direction === null || !Number.isInteger(direction) || direction < -1 || direction > 1) return null
  return direction as -1 | 0 | 1
}

/** Strictly decode the TDX `/trade` response into the existing TradePrint contract. */
export function parseAshareTradePayload(raw: unknown): TdxTick[] {
  let items: unknown = raw
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const body = raw as Record<string, unknown>
    items = body.items ?? body.ticks ?? body.trades
  }
  if (!Array.isArray(items)) throw new Error('invalid A-share trade payload')

  const ticks: TdxTick[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('invalid A-share trade row')
    const row = item as Record<string, unknown>
    const time = hhmmss(row.time)
    const eventTime = parseTradeEventTime(row.eventTime ?? row.timestamp ?? row.ts ?? row.time)
    const price = numberValue(row.price)
    const volume = numberValue(row.volume ?? row.qty ?? row.quantity)
    const direction = normalizedDirection(row.direction ?? row.dir)
    if (!time || price === null || price <= 0 || volume === null || volume <= 0 || direction === null) {
      throw new Error('invalid A-share trade row')
    }
    ticks.push({
      time,
      ...(eventTime === undefined ? {} : { eventTime }),
      price,
      volume: Math.round(volume),
      direction,
    })
  }
  return ticks
}

function tdxToPrint(tick: TdxTick, previousSide: 'buy' | 'sell'): TradePrint {
  const side = tick.direction > 0 ? 'buy' : tick.direction < 0 ? 'sell' : previousSide
  return {
    id: hashTrade(['tdx', tick.time, tick.price, tick.volume, tick.direction]),
    time: tick.time,
    ...(tick.eventTime === undefined ? {} : { eventTime: tick.eventTime }),
    price: tick.price,
    size: tick.volume,
    side,
    direction: tick.direction as -1 | 0 | 1,
  }
}

/** Convert TDX rows to newest-first TradePrints while preserving neutral direction semantics. */
export function mapAshareTrades(ticks: readonly TdxTick[]): TradePrint[] {
  const rows: TradePrint[] = []
  let previousSide: 'buy' | 'sell' = 'buy'
  for (const tick of ticks) {
    const print = tdxToPrint(tick, previousSide)
    rows.push(print)
    previousSide = print.side
  }
  return rows.reverse()
}

/**
 * Aggregate newest-first real trades into 1-minute footprint bars.
 * Empty input stays empty: callers must show the provider status instead of
 * filling the chart with generated bars.
 */
export function aggregateTradesToFootprintBars(
  trades: readonly TradePrint[],
  tickSize: number,
  nowMs = Date.now(),
  maxBars = 48,
): FootprintBar[] {
  if (trades.length === 0 || !Number.isFinite(tickSize) || tickSize <= 0) return []
  const safeMaxBars = Math.max(1, Math.floor(maxBars))
  const dayStart = Math.floor(nowMs / 86_400_000) * 86_400_000
  type MutableBar = {
    time: number
    open: number
    high: number
    low: number
    close: number
    levels: Map<number, FootprintLevel>
    /** 每档首笔/末笔成交的毫秒时间（CERE-328 驻留时间） */
    span: Map<number, { first: number; last: number }>
  }
  const byMinute = new Map<number, MutableBar>()
  for (const trade of trades.slice().reverse()) {
    let barTime: number
    let tradeMs: number
    if (trade.eventTime !== undefined && Number.isFinite(trade.eventTime)) {
      barTime = Math.floor(trade.eventTime / 60_000) * 60
      tradeMs = trade.eventTime
    } else {
      const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(trade.time)
      if (!match) continue
      const hour = Number(match[1])
      const minute = Number(match[2])
      const second = Number(match[3])
      if (hour > 23 || minute > 59 || second > 59) continue
      const minuteOfDay = hour * 60 + minute
      barTime = (dayStart + minuteOfDay * 60_000) / 1000
      tradeMs = dayStart + (minuteOfDay * 60 + second) * 1000
    }
    const price = Math.round(trade.price / tickSize) * tickSize
    let bar = byMinute.get(barTime)
    if (!bar) {
      bar = { time: barTime, open: price, high: price, low: price, close: price, levels: new Map(), span: new Map() }
      byMinute.set(barTime, bar)
    }
    bar.close = price
    bar.high = Math.max(bar.high, price)
    bar.low = Math.min(bar.low, price)
    const level = bar.levels.get(price) ?? { price, bidVolume: 0, askVolume: 0, trades: 0, dwellMs: 0 }
    if (trade.side === 'buy') level.askVolume += trade.size
    else level.bidVolume += trade.size
    level.trades = (level.trades ?? 0) + 1
    const sp = bar.span.get(price)
    if (sp) {
      if (tradeMs < sp.first) sp.first = tradeMs
      if (tradeMs > sp.last) sp.last = tradeMs
      level.dwellMs = sp.last - sp.first
    } else {
      bar.span.set(price, { first: tradeMs, last: tradeMs })
      level.dwellMs = 0
    }
    bar.levels.set(price, level)
  }

  const bars: FootprintBar[] = []
  for (const bar of [...byMinute.values()].sort((a, b) => a.time - b.time).slice(-safeMaxBars)) {
    const levels = [...bar.levels.values()].sort((a, b) => b.price - a.price)
    let bidVolume = 0
    let askVolume = 0
    let trades = 0
    let pocPrice = bar.close
    let pocVolume = -1
    for (const level of levels) {
      bidVolume += level.bidVolume
      askVolume += level.askVolume
      trades += level.trades ?? 0
      const volume = level.bidVolume + level.askVolume
      if (volume > pocVolume) {
        pocVolume = volume
        pocPrice = level.price
      }
    }
    bars.push({
      time: bar.time,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      levels,
      totalVolume: bidVolume + askVolume,
      delta: askVolume - bidVolume,
      bidVolume,
      askVolume,
      pocPrice,
      pocVolume,
      trades,
    })
  }
  return bars
}

export type RealTradeSummary = {
  spread: number | null
  bidImbalancePct: number | null
  delta: number
  cvd: number
  aggressorBuyPct: number
  poc: number
  vwap: number
}

/** Derive trade-only summary fields; book-dependent fields remain null. */
export function summarizeRealTrades(trades: readonly TradePrint[]): RealTradeSummary | null {
  if (trades.length === 0) return null
  const eventTimes = trades
    .map((trade) => trade.eventTime)
    .filter((value): value is number => value !== undefined && Number.isFinite(value))
  const latestEventTime = eventTimes.length > 0 ? Math.max(...eventTimes) : null
  const latestMinute = trades[0].time.slice(0, 5)
  const latestEventMinute = latestEventTime === null ? null : Math.floor(latestEventTime / 60_000)
  const byPrice = new Map<number, number>()
  let delta = 0
  let cvd = 0
  let buyCount = 0
  let totalVolume = 0
  let priceVolume = 0
  for (const trade of trades) {
    const signedSize = trade.side === 'buy' ? trade.size : -trade.size
    cvd += signedSize
    if (
      (latestEventMinute !== null && trade.eventTime !== undefined && Math.floor(trade.eventTime / 60_000) === latestEventMinute) ||
      (latestEventMinute === null && trade.time.slice(0, 5) === latestMinute)
    ) {
      delta += signedSize
    }
    if (trade.side === 'buy') buyCount++
    totalVolume += trade.size
    priceVolume += trade.price * trade.size
    byPrice.set(trade.price, (byPrice.get(trade.price) ?? 0) + trade.size)
  }
  let poc = trades[0].price
  let pocVolume = -1
  for (const [price, volume] of byPrice) {
    if (volume > pocVolume) {
      poc = price
      pocVolume = volume
    }
  }
  return {
    spread: null,
    bidImbalancePct: null,
    delta,
    cvd,
    aggressorBuyPct: (buyCount / trades.length) * 100,
    poc,
    vwap: totalVolume > 0 ? priceVolume / totalVolume : trades[0].price,
  }
}
export type RealOrderflowSummary = RealTradeSummary & {
  source: OrderflowSource
  provenance: 'REAL_TRADE' | 'REAL_TRADE_L2'
  /** Latest provider event time among the real trade and L2 inputs. */
  timestamp: number | null
}

/** Compose real trade metrics with optional real L2 fields without fixture fallback. */
export function summarizeRealOrderflow(
  trades: readonly TradePrint[],
  l2: RealL2Snapshot | null,
  source: OrderflowSource,
): RealOrderflowSummary | null {
  const tradeSummary = summarizeRealTrades(trades)
  if (!tradeSummary) return null

  const eventTimes = trades
    .map((trade) => trade.eventTime)
    .filter((value): value is number => value !== undefined && Number.isFinite(value))
  if (l2?.timestamp !== null && l2?.timestamp !== undefined && Number.isFinite(l2.timestamp)) {
    eventTimes.push(l2.timestamp)
  }
  return {
    ...tradeSummary,
    spread: l2?.spread ?? null,
    bidImbalancePct: l2?.depthImbalancePct ?? null,
    source,
    provenance: l2 ? 'REAL_TRADE_L2' : 'REAL_TRADE',
    timestamp: eventTimes.length > 0 ? Math.max(...eventTimes) : null,
  }
}
export type AShareTradeFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
export type AShareTradeAdapterOptions = {
  fetchImpl?: AShareTradeFetch
  endpoint?: string
  pollMs?: number
  timeoutMs?: number
  maxTrades?: number
  now?: () => number
  /** 连续失败后的退避上限。上游持续 502 时轮询降到这个间隔，不再以 pollMs 打上游。 */
  backoffMaxMs?: number
  /** 抖动源，注入用；返回 [0,1)。 */
  random?: () => number
}

type AShareStore = {
  symbol: string
  state: OrderflowTradeState
  listeners: Set<OrderflowListener>
  seen: Set<string>
  seenOrder: string[]
  timer: ReturnType<typeof setTimeout> | undefined
  generation: number
  active: boolean
  pollInFlight: boolean
}

function tdxKey(tick: TdxTick): string {
  return `${tick.time}|${tick.price}|${tick.volume}|${tick.direction}`
}

/**
 * 连续失败后的重试间隔：指数退避 + 抖动，封顶 backoffMaxMs。
 *
 * failures=0 表示上一轮成功，用正常轮询间隔。上游持续 502 时，退避把请求速率从
 * 每 pollMs 一次压到每 backoffMaxMs 一次——一个后端不可用的面板不应该有能力
 * 拖垮本地服务。抖动避免多个品种的退避时钟对齐后同时打上游。
 */
export function ashareRetryDelayMs(
  failures: number,
  pollMs: number,
  backoffMaxMs: number,
  random: () => number,
): number {
  if (failures <= 0) return pollMs
  const exponential = Math.min(pollMs * 2 ** (failures - 1), backoffMaxMs)
  const jitter = 1 + random() * 0.25
  return Math.min(Math.round(exponential * jitter), backoffMaxMs)
}

function createAshareStore(symbol: string): AShareStore {
  return {
    symbol,
    state: errorState(ASHARE_TRADE_SOURCE, symbol, 'STALE', [], null, null),
    listeners: new Set(),
    seen: new Set(),
    seenOrder: [],
    timer: undefined,
    generation: 0,
    active: false,
    pollInFlight: false,
  }
}

function notifyStore(store: AShareStore): void {
  for (const listener of store.listeners) listener()
}

function updateStore(store: AShareStore, patch: Partial<OrderflowTradeState>): void {
  store.state = { ...store.state, ...patch }
  notifyStore(store)
}

function stopAshareStore(store: AShareStore): void {
  store.active = false
  store.generation++
  clearTimeout(store.timer)
  store.timer = undefined
  store.pollInFlight = false
}

function asShareErrorCode(value: unknown, timedOut: boolean): OrderflowErrorCode {
  if (value === 'HTTP_ERROR' || value === 'INVALID_PAYLOAD' || value === 'TIMEOUT') return value
  return timedOut ? 'TIMEOUT' : 'NETWORK_ERROR'
}

export function createAshareTradeAdapter(options: AShareTradeAdapterOptions = {}): OrderflowTradeAdapter {
  const fetchImpl = options.fetchImpl ?? fetch
  const endpoint = options.endpoint ?? '/api/atrade'
  const pollMs = Math.max(250, Math.floor(options.pollMs ?? A_SHARE_POLL_MS))
  const timeoutMs = Math.max(250, Math.floor(options.timeoutMs ?? 6_000))
  const maxTrades = Math.max(1, Math.floor(options.maxTrades ?? MAX_TRADES))
  const backoffMaxMs = Math.max(pollMs, Math.floor(options.backoffMaxMs ?? A_SHARE_BACKOFF_MAX_MS))
  const random = options.random ?? Math.random
  const now = options.now ?? Date.now
  const stores = new Map<string, AShareStore>()
  // 连续失败计数按品种保存，且**不随 store 生命周期销毁**。面板重挂载会走
  // subscribe → 立即 poll 这条路；若失败计数跟着 store 一起没了，重挂载抖动就能
  // 绕过退避，退化回请求风暴（CERE-383 的实际形态）。
  const failureLedger = new Map<string, number>()

  function getStore(symbol: string): AShareStore {
    const key = normalizedSymbol(symbol)
    let store = stores.get(key)
    if (!store) {
      store = createAshareStore(key)
      stores.set(key, store)
    }
    return store
  }

  async function poll(store: AShareStore, generation: number): Promise<void> {
    if (!store.active || store.generation !== generation || store.pollInFlight) return
    store.pollInFlight = true
    let timeout: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    try {
      const controller = new AbortController()
      const timeoutSignal = new Promise<Response>((_, reject) => {
        timeout = setTimeout(() => {
          timedOut = true
          controller.abort()
          reject(new Error('A-share trade request timed out'))
        }, timeoutMs)
      })
      const response = await Promise.race([
        fetchImpl(`${endpoint}?symbol=${encodeURIComponent(store.symbol)}`, {
          method: 'GET',
          cache: 'no-store',
          headers: { accept: 'application/json' },
          signal: controller.signal,
        }),
        timeoutSignal,
      ])
      clearTimeout(timeout)
      timeout = undefined
      if (!response.ok) throw Object.assign(new Error(`A-share trade request failed (HTTP ${response.status})`), { code: 'HTTP_ERROR' })
      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        throw Object.assign(new Error('A-share provider returned invalid JSON'), { code: 'INVALID_PAYLOAD' })
      }
      const ticks = parseAshareTradePayload(payload)
      if (!store.active || store.generation !== generation) return
      if (ticks.length === 0) {
        failureLedger.delete(store.symbol)
        updateStore(store, { status: 'STALE', error: undefined })
      } else {
        const freshTicks: TdxTick[] = []
        for (const tick of ticks) {
          const key = tdxKey(tick)
          if (store.seen.has(key)) continue
          store.seen.add(key)
          store.seenOrder.push(key)
          freshTicks.push(tick)
        }
        const freshPrints = mapAshareTrades(freshTicks)
        const nextTrades = freshPrints.length > 0 ? [...freshPrints, ...store.state.trades].slice(0, maxTrades) : store.state.trades
        while (store.seenOrder.length > maxTrades * 4) {
          const oldKey = store.seenOrder.shift()
          if (oldKey !== undefined) store.seen.delete(oldKey)
        }
        const epochTimes = freshTicks
          .map((tick) => tick.eventTime)
          .filter((value): value is number => value !== undefined && Number.isFinite(value))
        const latestEventTime = epochTimes.length > 0
          ? Math.max(...epochTimes)
          : store.state.lastEventTime
        failureLedger.delete(store.symbol)
        updateStore(store, {
          status: 'LIVE',
          trades: nextTrades,
          lastUpdated: now(),
          lastEventTime: latestEventTime,
          error: undefined,
        })
      }
    } catch (error) {
      if (!store.active || store.generation !== generation) return
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined
      const failures = (failureLedger.get(store.symbol) ?? 0) + 1
      failureLedger.set(store.symbol, failures)
      const message = error instanceof Error ? error.message : 'A-share trade request failed'
      const retryMs = ashareRetryDelayMs(failures, pollMs, backoffMaxMs, random)
      updateStore(store, {
        status: 'ERROR',
        error: {
          code: asShareErrorCode(code, timedOut),
          message: `${message}（连续失败 ${failures} 次，${Math.round(retryMs / 1000)}s 后重试）`,
        },
      })
    } finally {
      clearTimeout(timeout)
      store.pollInFlight = false
      if (store.active && store.generation === generation) {
        const delay = ashareRetryDelayMs(failureLedger.get(store.symbol) ?? 0, pollMs, backoffMaxMs, random)
        store.timer = setTimeout(() => void poll(store, generation), delay)
      }
    }
  }

  return {
    subscribe(symbol, listener) {
      if (!isAShareTradeSymbol(symbol)) return () => {}
      const store = getStore(symbol)
      store.listeners.add(listener)
      if (!store.active) {
        store.active = true
        const generation = store.generation
        // 重挂载不得绕过退避：上游还在失败时按退避排期，而不是立刻再打一次。
        const failures = failureLedger.get(store.symbol) ?? 0
        if (failures > 0) {
          const delay = ashareRetryDelayMs(failures, pollMs, backoffMaxMs, random)
          store.timer = setTimeout(() => void poll(store, generation), delay)
        } else {
          void poll(store, generation)
        }
      }
      listener()
      return () => {
        store.listeners.delete(listener)
        if (store.listeners.size === 0) {
          stopAshareStore(store)
          stores.delete(store.symbol)
        }
      }
    },
    getSnapshot(symbol) {
      return isAShareTradeSymbol(symbol) ? getStore(symbol).state : unsupportedState(symbol)
    },
  }
}

export type BinanceTradeSocket = {
  onopen: (() => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: (() => void) | null
  onclose: (() => void) | null
  close(): void
}
export type BinanceTradeSocketFactory = (url: string) => BinanceTradeSocket
export type BinanceTradeAdapterOptions = {
  webSocket?: BinanceTradeSocketFactory
  maxTrades?: number
  staleAfterMs?: number
  retryMs?: number
  now?: () => number
}

export type BinanceTradePayload = {
  symbol: string
  tradeId: number
  price: number
  quantity: number
  eventTime: number
  side: 'buy' | 'sell'
}

/** Strictly decode a Binance `@trade` event. `m=true` means aggressor sell. */
export function parseBinanceTradePayload(raw: unknown, expectedSymbol: string): BinanceTradePayload {
  let payload: unknown = raw
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch {
      throw new Error('invalid Binance trade payload')
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('invalid Binance trade payload')
  const body = payload as Record<string, unknown>
  const symbol = typeof body.s === 'string' ? body.s.toUpperCase() : ''
  const expected = toBinanceSymbol(expectedSymbol)
  const tradeId = numberValue(body.t)
  const price = numberValue(body.p)
  const quantity = numberValue(body.q)
  const eventTime = numberValue(body.T ?? body.E)
  if (!expected || symbol !== expected || tradeId === null || !Number.isSafeInteger(tradeId) || tradeId < 0 || price === null || price <= 0 || quantity === null || quantity <= 0 || eventTime === null || eventTime < 0 || typeof body.m !== 'boolean') {
    throw new Error('invalid Binance trade payload')
  }
  return {
    symbol,
    tradeId: tradeId!,
    price: price!,
    quantity: quantity!,
    eventTime: eventTime!,
    side: body.m ? 'sell' : 'buy',
  }
}
function binanceToPrint(trade: BinanceTradePayload): TradePrint {
  const date = new Date(trade.eventTime)
  return {
    id: hashTrade(['binance', trade.symbol, trade.tradeId]),
    time: date.toISOString().slice(11, 19),
    eventTime: trade.eventTime,
    price: trade.price,
    size: trade.quantity,
    side: trade.side,
    direction: trade.side === 'buy' ? 1 : -1,
  }
}

type BinanceStore = {
  symbol: string
  state: OrderflowTradeState
  listeners: Set<OrderflowListener>
  ws: BinanceTradeSocket | null
  retryTimer: ReturnType<typeof setTimeout> | undefined
  staleTimer: ReturnType<typeof setTimeout> | undefined
  started: boolean
  destroyed: boolean
  generation: number
  seen: Set<number>
  seenOrder: number[]
}

function createBinanceStore(symbol: string): BinanceStore {
  return {
    symbol,
    state: errorState(BINANCE_TRADE_SOURCE, symbol, 'STALE', [], null, null),
    listeners: new Set(),
    ws: null,
    retryTimer: undefined,
    staleTimer: undefined,
    started: false,
    destroyed: false,
    generation: 0,
    seen: new Set(),
    seenOrder: [],
  }
}

function notifyBinance(store: BinanceStore): void {
  for (const listener of store.listeners) listener()
}

function updateBinance(store: BinanceStore, patch: Partial<OrderflowTradeState>): void {
  store.state = { ...store.state, ...patch }
  notifyBinance(store)
}

export function createBinanceTradeAdapter(options: BinanceTradeAdapterOptions = {}): OrderflowTradeAdapter {
  const createWebSocket = options.webSocket ?? ((url: string) => new WebSocket(url) as unknown as BinanceTradeSocket)
  const maxTrades = Math.max(1, Math.floor(options.maxTrades ?? MAX_TRADES))
  const staleAfterMs = Math.max(250, Math.floor(options.staleAfterMs ?? STALE_AFTER_MS))
  const retryMs = Math.max(250, Math.floor(options.retryMs ?? BINANCE_RETRY_MS))
  const now = options.now ?? Date.now
  const stores = new Map<string, BinanceStore>()

  function getStore(symbol: string): BinanceStore {
    const key = toBinanceSymbol(symbol)!
    let store = stores.get(key)
    if (!store) {
      store = createBinanceStore(key)
      stores.set(key, store)
    }
    return store
  }

  function clearTimers(store: BinanceStore): void {
    clearTimeout(store.retryTimer)
    clearTimeout(store.staleTimer)
    store.retryTimer = undefined
    store.staleTimer = undefined
  }

  function scheduleRetry(store: BinanceStore, generation: number): void {
    if (store.destroyed || store.retryTimer !== undefined || store.listeners.size === 0) return
    store.retryTimer = setTimeout(() => {
      store.retryTimer = undefined
      if (!store.destroyed && store.generation === generation) connect(store, generation)
    }, retryMs)
  }

  function armStale(store: BinanceStore, generation: number, updatedAt: number): void {
    clearTimeout(store.staleTimer)
    store.staleTimer = setTimeout(() => {
      if (store.destroyed || store.generation !== generation || store.state.lastUpdated !== updatedAt) return
      updateBinance(store, { status: 'STALE', error: undefined })
    }, staleAfterMs)
  }

  function connect(store: BinanceStore, generation: number): void {
    if (store.destroyed || store.ws !== null || generation !== store.generation) return
    if (typeof WebSocket === 'undefined' && !options.webSocket) {
      updateBinance(store, {
        status: 'ERROR',
        error: { code: 'WEBSOCKET_UNAVAILABLE', message: 'WebSocket is unavailable in this runtime' },
      })
      return
    }
    let socket: BinanceTradeSocket
    try {
      socket = createWebSocket(`${BINANCE_TRADE_WS_URL}/${store.symbol.toLowerCase()}@trade`)
    } catch {
      updateBinance(store, {
        status: 'ERROR',
        error: { code: 'SOCKET_ERROR', message: 'Unable to open Binance trade stream' },
      })
      scheduleRetry(store, generation)
      return
    }
    store.ws = socket
    socket.onopen = () => {
      if (store.destroyed || store.ws !== socket || generation !== store.generation) return
    }
    socket.onmessage = (event) => {
      if (store.destroyed || store.ws !== socket || generation !== store.generation) return
      try {
        const trade = parseBinanceTradePayload(event.data, store.symbol)
        if (store.seen.has(trade.tradeId)) return
        store.seen.add(trade.tradeId)
        store.seenOrder.push(trade.tradeId)
        while (store.seenOrder.length > maxTrades * 4) {
          const oldTradeId = store.seenOrder.shift()
          if (oldTradeId !== undefined) store.seen.delete(oldTradeId)
        }
        const print = binanceToPrint(trade)
        const updatedAt = now()
        updateBinance(store, {
          status: 'LIVE',
          trades: [print, ...store.state.trades].slice(0, maxTrades),
          lastUpdated: updatedAt,
          lastEventTime: trade.eventTime,
          error: undefined,
        })
        armStale(store, generation, updatedAt)
      } catch (error) {
        clearTimeout(store.staleTimer)
        store.staleTimer = undefined
        updateBinance(store, {
          status: 'ERROR',
          error: { code: 'INVALID_PAYLOAD', message: error instanceof Error ? error.message : 'Invalid Binance trade payload' },
        })
      }
    }
    socket.onerror = () => {
      if (store.destroyed || store.ws !== socket || generation !== store.generation) return
      updateBinance(store, {
        status: 'ERROR',
        error: { code: 'SOCKET_ERROR', message: 'Binance trade stream socket error' },
      })
      socket.close()
    }
    socket.onclose = () => {
      if (store.destroyed || store.ws !== socket || generation !== store.generation) return
      store.ws = null
      clearTimeout(store.staleTimer)
      store.staleTimer = undefined
      if (store.state.status !== 'ERROR') updateBinance(store, { status: 'STALE', error: undefined })
      scheduleRetry(store, generation)
    }
  }

  return {
    subscribe(symbol, listener) {
      const normalized = toBinanceSymbol(symbol)
      if (!normalized) return () => {}
      const store = getStore(normalized)
      store.listeners.add(listener)
      if (!store.started) {
        store.started = true
        store.destroyed = false
        store.generation++
        connect(store, store.generation)
      }
      listener()
      return () => {
        store.listeners.delete(listener)
        if (store.listeners.size > 0) return
        store.destroyed = true
        store.generation++
        clearTimers(store)
        if (store.ws) {
          store.ws.onopen = null
          store.ws.onmessage = null
          store.ws.onerror = null
          store.ws.onclose = null
          store.ws.close()
          store.ws = null
        }
        stores.delete(store.symbol)
      }
    },
    getSnapshot(symbol) {
      return toBinanceSymbol(symbol) ? getStore(symbol).state : unsupportedState(symbol)
    },
  }
}

const ashareAdapter = createAshareTradeAdapter()
const binanceAdapter = createBinanceTradeAdapter()

function adapterFor(symbol: string): OrderflowTradeAdapter | null {
  if (isAShareTradeSymbol(symbol)) return ashareAdapter
  if (normalizeCryptoSymbol(symbol)) return binanceAdapter
  return null
}

/** Shared React hook for Tape/Footprint/Flow Summary consumers. */
export function useOrderflowTrades(symbol: string): OrderflowTradeState {
  const adapter = adapterFor(symbol)
  const subscribe = useCallback(
    (listener: OrderflowListener) => adapter?.subscribe(symbol, listener) ?? (() => {}),
    [adapter, symbol],
  )
  const getSnapshot = useCallback(
    () => adapter?.getSnapshot(symbol) ?? unsupportedState(symbol),
    [adapter, symbol],
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function getOrderflowTradeSnapshot(symbol: string): OrderflowTradeState {
  return adapterFor(symbol)?.getSnapshot(symbol) ?? unsupportedState(symbol)
}

/**
 * 纯符号推导：这个标的有没有实时逐笔适配器。
 * 等价于旧的 `useOrderflowTrades(symbol).source !== null`，但不订阅数据流 ——
 * 不支持的标的 source 恒为 null，Binance store 建仓时 source 就已经是 BINANCE_TRADE_SOURCE，
 * 所以这个布尔从来不需要把逐笔数组拉进组件树。
 */
export function hasOrderflowAdapter(symbol: string): boolean {
  return adapterFor(symbol) !== null
}

/**
 * 命令式订阅（React 之外）。给「把增量直接喂给渲染引擎」的调用方用，
 * 这样逐笔数组不会进入 render，也就不会每条成交重渲染整棵面板树。
 * 返回值是退订函数；不支持的标的返回 no-op。
 */
export function subscribeOrderflowTrades(symbol: string, listener: OrderflowListener): () => void {
  return adapterFor(symbol)?.subscribe(symbol, listener) ?? (() => {})
}

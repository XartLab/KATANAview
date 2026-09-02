import { createRealL2Snapshot, type L2Level } from './orderflow-data'

export const BINANCE_DEPTH_SOURCE = 'Binance USDS-M Futures'
export const BINANCE_DEPTH_REST_URL = 'https://fapi.binance.com/fapi/v1/depth'
export const BINANCE_DEPTH_REST_LIMIT = 1_000

export type BinanceDepthDelta = {
  symbol: string | null
  eventTime: number | null
  firstUpdateId: number
  lastUpdateId: number
  previousUpdateId: number
  bids: L2Level[]
  asks: L2Level[]
}

export type BinanceDepthSnapshot = {
  symbol: string | null
  lastUpdateId: number
  bids: L2Level[]
  asks: L2Level[]
}

export type BinanceDepthBook = {
  bids: Map<number, number>
  asks: Map<number, number>
  lastUpdateId: number
}

export type BinanceDepthL2Snapshot = {
  bids: L2Level[]
  asks: L2Level[]
  bestBid: number | null
  bestAsk: number | null
  spread: number | null
  depthImbalancePct: number | null
  timestamp: number | null
  provenance: string | null
}

function asObject(raw: unknown, label: string): Record<string, unknown> {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown
    } catch {
      throw new Error(`Invalid Binance ${label} payload: malformed JSON`)
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid Binance ${label} payload: expected an object`)
  }
  return value as Record<string, unknown>
}

function parseUpdateId(value: unknown, field: string): number {
  const id = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN
  if (!Number.isSafeInteger(id) || id < 0) {
    throw new Error(`Invalid Binance depth payload: ${field} is invalid`)
  }
  return id
}

function parseEventTime(value: unknown): number | null {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return null
  const time = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN
  if (!Number.isFinite(time) || time < 0) {
    throw new Error('Invalid Binance depth payload: event time is invalid')
  }
  return time
}

function parseLevels(raw: unknown, side: 'bids' | 'asks', allowZero: boolean): L2Level[] {
  if (!Array.isArray(raw)) throw new Error(`Invalid Binance depth payload: ${side} must be an array`)
  const levels: L2Level[] = []
  for (const level of raw) {
    if (!Array.isArray(level) || level.length < 2) {
      throw new Error(`Invalid Binance depth payload: ${side} level must be [price, quantity]`)
    }
    const price = typeof level[0] === 'number' || typeof level[0] === 'string' ? Number(level[0]) : NaN
    const quantity = typeof level[1] === 'number' || typeof level[1] === 'string' ? Number(level[1]) : NaN
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity < 0 || (!allowZero && quantity === 0)) {
      throw new Error(`Invalid Binance depth payload: ${side} level contains an invalid value`)
    }
    levels.push([price, quantity])
  }
  return levels
}

function normalizeSymbol(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  return typeof raw === 'string' ? raw.toUpperCase().replace(/[-_]/g, '') : null
}

function validateSymbol(raw: unknown, expectedSymbol: string | null): string | null {
  const normalized = normalizeSymbol(raw)
  if (normalized === null) return null
  if (expectedSymbol !== null && normalized !== normalizeSymbol(expectedSymbol)) {
    throw new Error('Invalid Binance depth payload: symbol mismatch')
  }
  return normalized
}

export function parseBinanceDepthEvent(raw: unknown, expectedSymbol?: string | null): BinanceDepthDelta {
  const msg = asObject(raw, 'depth')
  const symbol = validateSymbol(msg.s, expectedSymbol ?? null)
  const firstUpdateId = parseUpdateId(msg.U, 'U')
  const lastUpdateId = parseUpdateId(msg.u, 'u')
  const previousUpdateId = parseUpdateId(msg.pu, 'pu')
  if (firstUpdateId > lastUpdateId) throw new Error('Invalid Binance depth payload: U is greater than u')
  return {
    symbol,
    eventTime: parseEventTime(msg.E),
    firstUpdateId,
    lastUpdateId,
    previousUpdateId,
    bids: parseLevels(msg.b, 'bids', true),
    asks: parseLevels(msg.a, 'asks', true),
  }
}

export function parseBinanceDepthSnapshot(raw: unknown, expectedSymbol?: string | null): BinanceDepthSnapshot {
  const msg = asObject(raw, 'depth snapshot')
  const symbol = validateSymbol(msg.symbol ?? msg.s, expectedSymbol ?? null)
  return {
    symbol,
    lastUpdateId: parseUpdateId(msg.lastUpdateId, 'lastUpdateId'),
    bids: parseLevels(msg.bids, 'bids', false),
    asks: parseLevels(msg.asks, 'asks', false),
  }
}

export function createBinanceDepthBook(snapshot: BinanceDepthSnapshot): BinanceDepthBook {
  return {
    bids: new Map(snapshot.bids),
    asks: new Map(snapshot.asks),
    lastUpdateId: snapshot.lastUpdateId,
  }
}

export function applyBinanceDepthDelta(book: BinanceDepthBook, delta: BinanceDepthDelta): void {
  applySide(book.bids, delta.bids)
  applySide(book.asks, delta.asks)
  book.lastUpdateId = delta.lastUpdateId
}

function applySide(target: Map<number, number>, levels: readonly L2Level[]): void {
  for (const [price, quantity] of levels) {
    if (quantity === 0) target.delete(price)
    else target.set(price, quantity)
  }
}

export function materializeBinanceDepthBook(
  book: BinanceDepthBook,
  maxLevels = BINANCE_DEPTH_REST_LIMIT,
): { bids: L2Level[]; asks: L2Level[] } {
  const limit = Math.max(1, Math.floor(maxLevels))
  const bids = [...book.bids.entries()].sort((a, b) => b[0] - a[0]).slice(0, limit)
  const asks = [...book.asks.entries()].sort((a, b) => a[0] - b[0]).slice(0, limit)
  return { bids, asks }
}

export function snapshotFromBinanceDepthBook(
  book: BinanceDepthBook,
  maxLevels = BINANCE_DEPTH_REST_LIMIT,
  timestamp: number | null = null,
): BinanceDepthL2Snapshot {
  const levels = materializeBinanceDepthBook(book, maxLevels)
  return createRealL2Snapshot({
    bids: levels.bids,
    asks: levels.asks,
    timestamp,
    provenance: BINANCE_DEPTH_SOURCE,
  })
}

export function isInitialBinanceDepthDelta(delta: BinanceDepthDelta, snapshotUpdateId: number): boolean {
  return delta.firstUpdateId <= snapshotUpdateId && snapshotUpdateId <= delta.lastUpdateId
}

export function isConsecutiveBinanceDepthDelta(delta: BinanceDepthDelta, previousUpdateId: number): boolean {
  return delta.previousUpdateId === previousUpdateId
}

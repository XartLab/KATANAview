/**
 * GET /api/aliquidation?symbol=BTC-USDT&price=64000&tick=0.5&limit=60
 *
 * Server-side liquidation data proxy. Mirrors app/api/alternative-data/slices:
 * runtime nodejs + force-dynamic, provider chosen by env, Cache-Control no-store.
 *
 * LIQUIDATION_PROVIDER:
 *   fixture  (default) → deterministic demo events via seedLiquidations.
 *   offline            → explicit no-data mode (UNAVAILABLE).
 *   binance            → server-side Binance USDS-M `!forceOrder@arr` stream.
 *
 * The browser NEVER connects to Binance — it only polls this same-origin route.
 * Upstream failures surface as STALE/UNAVAILABLE, never a 500 that crashes the
 * panel, and never a silent fallback to fixture for a supported symbol.
 */

import { hashSeed, mulberry32 } from '@/lib/market-data'
import { normalizeCryptoSymbol } from '@/lib/market-data-real-sources'
import { createLiquidationMarketSource, seedLiquidations, type LiquidationResult } from '@/lib/liquidation-market'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }

export type LiquidationProvider = 'fixture' | 'offline' | 'binance'

export function configuredProvider(): LiquidationProvider {
  const value = process.env.LIQUIDATION_PROVIDER?.trim().toLowerCase()
  if (!value || value === 'fixture') return 'fixture'
  if (value === 'offline') return 'offline'
  if (value === 'binance') return 'binance'
  throw new Error('LIQUIDATION_PROVIDER must be fixture, offline, or binance')
}

// Module-level singleton: in a long-running Next.js server the Binance stream
// connects once and the bounded event cache persists across requests.
let liquidationSource: ReturnType<typeof createLiquidationMarketSource> | null = null

function source() {
  if (!liquidationSource) liquidationSource = createLiquidationMarketSource()
  return liquidationSource
}

function positiveNumber(value: string | null): number | null {
  if (!value) return null
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function inferTick(price: number): number {
  if (price > 10000) return 0.5
  if (price > 1000) return 0.1
  if (price > 100) return 0.01
  if (price > 10) return 0.001
  return 0.0001
}

/** Stable pseudo price for fixture mode when the client did not supply one. */
function defaultPriceForSymbol(symbol: string): number {
  const canonical = normalizeCryptoSymbol(symbol)
  const base = canonical ? canonical.slice(0, -5) : symbol.trim().toUpperCase()
  const rng = mulberry32(hashSeed(base))
  const tiers: Record<string, [number, number]> = {
    BTC: [64000, 8000],
    ETH: [3400, 500],
    SOL: [150, 30],
    BNB: [600, 80],
    DOGE: [0.14, 0.03],
    XRP: [0.55, 0.1],
    ADA: [0.45, 0.1],
    AVAX: [32, 6],
    DOT: [7, 1.5],
    LINK: [16, 3],
    LTC: [75, 12],
    MATIC: [0.6, 0.12],
  }
  const [basePrice, span] = tiers[base] ?? [100, 50]
  return basePrice + (rng() - 0.5) * span
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const symbol = (url.searchParams.get('symbol') ?? '').trim()
  if (!symbol) {
    return Response.json({ error: 'missing symbol' }, { status: 400, headers: noStore })
  }

  let mode: LiquidationProvider
  try {
    mode = configuredProvider()
  } catch (error) {
    return Response.json(
      { events: [], symbol: symbol.toUpperCase(), status: 'UNAVAILABLE', fetchedAt: new Date().toISOString(), source: 'config', cursor: 'config:error', error: { code: 'INVALID_PAYLOAD', message: error instanceof Error ? error.message : 'invalid provider config' } },
      { status: 400, headers: noStore },
    )
  }

  const price = positiveNumber(url.searchParams.get('price'))
  const tick = positiveNumber(url.searchParams.get('tick'))
  const limit = Math.max(1, Math.min(200, Math.floor(Number(url.searchParams.get('limit')) || 60)))

  try {
    if (mode === 'fixture') {
      const fixturePrice = price ?? defaultPriceForSymbol(symbol)
      const fixtureTick = tick ?? inferTick(fixturePrice)
      const events = seedLiquidations(symbol, fixturePrice, fixtureTick, Date.now(), limit)
      return Response.json(
        {
          events,
          symbol: symbol.toUpperCase(),
          status: 'LIVE',
          fetchedAt: new Date().toISOString(),
          source: 'fixture',
          cursor: `fixture:${symbol.toUpperCase()}:${events[0]?.time ?? 0}`,
        },
        { headers: noStore },
      )
    }
    if (mode === 'offline') {
      return Response.json(
        {
          events: [],
          symbol: symbol.toUpperCase(),
          status: 'UNAVAILABLE',
          fetchedAt: new Date().toISOString(),
          source: 'offline',
          cursor: 'offline:unavailable',
          error: { code: 'TIMEOUT', message: 'liquidation provider is configured offline' },
        },
        { headers: noStore },
      )
    }
    const result: LiquidationResult = await source().fetchLiquidationEvents({ symbol, limit })
    return Response.json(result, { headers: noStore })
  } catch (error) {
    // Never let an upstream failure crash the panel page with a 500.
    return Response.json(
      {
        events: [],
        symbol: symbol.toUpperCase(),
        status: 'UNAVAILABLE',
        fetchedAt: new Date().toISOString(),
        source: 'binance-usds-m-force-order',
        cursor: 'binance-usds-m-force-order:error',
        error: { code: 'TIMEOUT', message: error instanceof Error ? error.message : 'liquidation provider failed' },
      },
      { headers: noStore },
    )
  }
}

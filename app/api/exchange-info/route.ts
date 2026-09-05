// /api/exchange-info?symbol=BTC-USDT → { symbol, tickSize, stepSize, source, fetchedAt }
// Binance USDS-M `exchangeInfo` 的 PRICE_FILTER / LOT_SIZE 经服务端代理下发（CERE-328，PRD v2 footprint-panel.md §12）。
// 进程内 24h 缓存；上游失败 → 502，让客户端回落 inferTick 启发式。

import { normalizeCryptoSymbol, toBinanceSymbol } from '@/lib/market-data-real-sources'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const BINANCE_EXCHANGE_INFO_URL = 'https://fapi.binance.com/fapi/v1/exchangeInfo'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const noStore = { 'Cache-Control': 'no-store' }

type TickInfo = { symbol: string; tickSize: number; stepSize: number | null; source: string; fetchedAt: number }
const cache = new Map<string, TickInfo>()

type BinanceFilter = { filterType?: string; tickSize?: string; stepSize?: string }
type BinanceExchangeInfo = { symbols?: Array<{ symbol?: string; filters?: BinanceFilter[] }> }

/** 从 exchangeInfo 里抽出 symbol 的 tickSize/stepSize；找不到 → null */
export function extractTickInfo(payload: unknown, binanceSymbol: string): { tickSize: number; stepSize: number | null } | null {
  const info = payload as BinanceExchangeInfo
  const row = info?.symbols?.find((s) => s.symbol === binanceSymbol)
  if (!row?.filters) return null
  const price = row.filters.find((f) => f.filterType === 'PRICE_FILTER')
  const lot = row.filters.find((f) => f.filterType === 'LOT_SIZE')
  const tickSize = Number(price?.tickSize)
  if (!Number.isFinite(tickSize) || tickSize <= 0) return null
  const stepSize = Number(lot?.stepSize)
  return { tickSize, stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : null }
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const raw = url.searchParams.get('symbol')
  const canonical = raw ? normalizeCryptoSymbol(raw) : null
  const binanceSymbol = canonical ? toBinanceSymbol(canonical) : null
  if (!canonical || !binanceSymbol) {
    return Response.json({ error: 'symbol is required (crypto only)' }, { status: 400, headers: noStore })
  }
  const hit = cache.get(canonical)
  if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    return Response.json(hit, { headers: noStore })
  }
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const response = await Promise.race([
      fetch(`${BINANCE_EXCHANGE_INFO_URL}?symbol=${encodeURIComponent(binanceSymbol)}`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      }),
      new Promise<Response>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error('exchangeInfo request timeout'))
        }, 8_000)
      }),
    ])
    if (!response.ok) {
      return Response.json({ error: `exchangeInfo request failed (HTTP ${response.status})` }, { status: 502, headers: noStore })
    }
    const extracted = extractTickInfo(await response.json(), binanceSymbol)
    if (!extracted) {
      return Response.json({ error: `no PRICE_FILTER for ${binanceSymbol}` }, { status: 502, headers: noStore })
    }
    const info: TickInfo = { symbol: canonical, ...extracted, source: 'Binance USDS-M exchangeInfo', fetchedAt: Date.now() }
    cache.set(canonical, info)
    return Response.json(info, { headers: noStore })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'exchangeInfo request failed'
    return Response.json({ error: message }, { status: 502, headers: noStore })
  } finally {
    if (timer) clearTimeout(timer)
  }
}

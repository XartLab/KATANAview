import { BINANCE_DEPTH_REST_URL, BINANCE_DEPTH_REST_LIMIT, parseBinanceDepthSnapshot } from '@/lib/binance-depth'
import { normalizeCryptoSymbol, toBinanceSymbol } from '@/lib/market-data-real-sources'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }

function parseLimit(raw: string | null): number | null {
  if (raw === null) return BINANCE_DEPTH_REST_LIMIT
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > BINANCE_DEPTH_REST_LIMIT) return null
  return value
}

function parseSymbol(symbol: string | null): string | null {
  if (!symbol) return null
  const canonical = normalizeCryptoSymbol(symbol)
  if (!canonical) return null
  return toBinanceSymbol(canonical)
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const symbol = parseSymbol(url.searchParams.get('symbol'))
  if (!symbol) {
    return Response.json({ error: 'symbol is required' }, { status: 400, headers: noStore })
  }

  const limit = parseLimit(url.searchParams.get('limit'))
  if (limit === null) {
    return Response.json({ error: `limit must be an integer in [1, ${BINANCE_DEPTH_REST_LIMIT}]` }, { status: 400, headers: noStore })
  }

  const snapshotUrl = `${BINANCE_DEPTH_REST_URL}?symbol=${encodeURIComponent(symbol)}&limit=${encodeURIComponent(String(limit))}`
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const response = await Promise.race([
      fetch(snapshotUrl, {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      }),
      new Promise<Response>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error('snapshot request timeout'))
        }, 8_000)
      }),
    ])

    if (!response.ok) {
      return Response.json(
        {
          error: `snapshot request failed (HTTP ${response.status})`,
        },
        { status: 502, headers: noStore },
      )
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return Response.json({ error: 'invalid snapshot payload from upstream' }, { status: 502, headers: noStore })
    }
    const data = parseBinanceDepthSnapshot(payload, symbol)
    return Response.json({ data }, { headers: noStore })
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'depth snapshot unavailable' },
      { status: 502, headers: noStore },
    )
  } finally {
    clearTimeout(timer)
  }
}

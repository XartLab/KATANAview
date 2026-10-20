// A 股行情服务端代理。配置 KATANA_QUOTE_BRIDGE_URL 时，/api/aquote 通过本机
// quote bridge 获取快照；未配置时保留既有 TDX → 新浪路径。
//
// GET /api/aquote?symbols=600519.SS,300750.SZ
//   → { quotes: LiveQuote[], marketOpen, fetchedAt, source }

import { isAShareMarketOpen, parseSinaResponse, toSinaCode, type LiveQuote } from '@/lib/sina-quote'
import { fetchTdxQuotes } from '@/lib/tdx-serve'

export const runtime = 'nodejs' // TextDecoder('gbk') 需 full-icu（Node 默认带）
export const dynamic = 'force-dynamic'

const SINA_ENDPOINT = 'https://hq.sinajs.cn/list='
const SINA_HEADERS = {
  Referer: 'https://finance.sina.com.cn',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
}

let cache: { key: string; at: number; body: string } | null = null
const THROTTLE_MS = 1000

type BridgeItem = {
  symbol?: { code?: unknown; market?: unknown }
  name?: unknown
  price?: unknown
  last_close?: unknown
  prev_close?: unknown
  open?: unknown
  high?: unknown
  low?: unknown
  vol?: unknown
  amount?: unknown
}

function decodeGbk(buf: ArrayBuffer): string {
  try {
    return new TextDecoder('gbk').decode(buf)
  } catch {
    return new TextDecoder('latin1').decode(buf)
  }
}

function numeric(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function optionalNumeric(value: unknown): number {
  return numeric(value) ?? 0
}

function localBridgeSymbols(symbols: string[]): Map<string, string> {
  const expected = new Map<string, string>()
  for (const symbol of symbols) {
    const sinaCode = toSinaCode(symbol)
    const match = sinaCode?.match(/^(sh|sz|bj)(\d{6})$/)
    if (!match) continue
    const suffix = match[1] === 'sh' ? 'SS' : match[1].toUpperCase()
    const bridgeMarket = match[1].toUpperCase()
    expected.set(`${match[2]}.${bridgeMarket}`, `${match[2]}.${suffix}`)
  }
  return expected
}

function mapBridgeItems(items: BridgeItem[], expected: Map<string, string>): LiveQuote[] {
  const quotes: LiveQuote[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const code = String(item.symbol?.code ?? '')
    const market = String(item.symbol?.market ?? '').toUpperCase()
    const bridgeSymbol = `${code}.${market}`
    const symbol = expected.get(bridgeSymbol)
    if (!symbol || seen.has(symbol)) continue
    seen.add(symbol)

    const price = numeric(item.price)
    const prevClose = numeric(item.last_close ?? item.prev_close)
    if (price === null || prevClose === null) continue

    quotes.push({
      symbol,
      name: typeof item.name === 'string' ? item.name : '',
      price,
      prevClose,
      open: optionalNumeric(item.open),
      high: optionalNumeric(item.high),
      low: optionalNumeric(item.low),
      // The backend quote contract reports cumulative volume in shares and amount in yuan.
      volume: optionalNumeric(item.vol),
      amount: optionalNumeric(item.amount),
      // The current bridge does not expose depth or a source event timestamp.
      bids: [],
      asks: [],
      ts: '',
    })
  }
  return quotes
}

function noStoreJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function fetchLocalBridge(symbols: string[], bridgeUrl: string): Promise<Response> {
  const expected = localBridgeSymbols(symbols)
  if (expected.size === 0) {
    return noStoreJson({ quotes: [], marketOpen: isAShareMarketOpen(), fetchedAt: Date.now(), source: 'local-quote-bridge' })
  }

  const query = encodeURIComponent([...expected.keys()].join(','))
  const endpoint = `${bridgeUrl.replace(/\/+$/, '')}/quote?code=${query}`
  try {
    const response = await fetch(endpoint, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) {
      return noStoreJson({ error: `local quote bridge upstream ${response.status}`, quotes: [] }, 502)
    }

    const payload = (await response.json()) as { items?: BridgeItem[] }
    if (!Array.isArray(payload.items)) {
      return noStoreJson({ error: 'invalid local quote bridge response', quotes: [] }, 502)
    }

    const quotes = mapBridgeItems(payload.items, expected)
    if (quotes.length !== expected.size) {
      return noStoreJson({ error: 'local quote bridge returned incomplete quotes', quotes: [] }, 502)
    }

    return noStoreJson({
      quotes,
      marketOpen: isAShareMarketOpen(),
      fetchedAt: Date.now(),
      source: 'local-quote-bridge',
    })
  } catch {
    return noStoreJson({ error: 'local quote bridge request failed', quotes: [] }, 502)
  }
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const raw = (url.searchParams.get('symbols') ?? '').trim()
  if (!raw) {
    return noStoreJson({ error: 'missing symbols param' }, 400)
  }

  const symbols = raw.split(',').map((symbol) => symbol.trim()).filter(Boolean)
  const bridgeUrl = process.env.KATANA_QUOTE_BRIDGE_URL?.trim()
  if (bridgeUrl) return fetchLocalBridge(symbols, bridgeUrl)

  try {
    const tdx = await fetchTdxQuotes(symbols)
    if (tdx.length > 0) {
      return noStoreJson({ quotes: tdx, marketOpen: isAShareMarketOpen(), fetchedAt: Date.now(), source: 'tdx' })
    }
  } catch {
    // TDX serve 未起或超时，回落新浪快照。
  }

  const sinaCodes: string[] = []
  for (const symbol of symbols) {
    const code = toSinaCode(symbol)
    if (code) sinaCodes.push(code)
  }
  if (sinaCodes.length === 0) {
    return noStoreJson({ quotes: [], marketOpen: isAShareMarketOpen(), fetchedAt: Date.now(), source: 'sina' })
  }

  const key = sinaCodes.slice().sort().join(',')
  const now = Date.now()
  let body: string
  if (cache && cache.key === key && now - cache.at < THROTTLE_MS) {
    body = cache.body
  } else {
    try {
      const response = await fetch(SINA_ENDPOINT + sinaCodes.join(','), {
        headers: SINA_HEADERS,
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) {
        return noStoreJson({ error: `sina upstream ${response.status}`, quotes: [] }, 502)
      }
      body = decodeGbk(await response.arrayBuffer())
      cache = { key, at: now, body }
    } catch (error) {
      return noStoreJson({ error: `sina fetch failed: ${(error as Error).message}`, quotes: [] }, 502)
    }
  }

  return noStoreJson({
    quotes: parseSinaResponse(body),
    marketOpen: isAShareMarketOpen(now),
    fetchedAt: now,
    source: 'sina',
  })
}

// 全市场快照代理：转发 tdxcli-rs serve 的 /allquotes（~5200 只 A股实时）。
// GET /api/amarket → { quotes: Quote[], count, fetchedAt, source, status, error }
// 只有 TDX serve 返回的数据进入真实分析面板；不可达时由面板明确显示 UNAVAILABLE，
// 不用 fixture 冒充分析结果。
// ~3MB 响应，2s 内复用缓存避免多面板并发重复拉全市场。

import { isAShareMarketOpen } from '@/lib/sina-quote'
import { fetchTdxAllQuotes } from '@/lib/tdx-serve'
import type { Quote } from '@/lib/market-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let cache: { at: number; quotes: Quote[] } | null = null
const THROTTLE_MS = 2000

type AMarketStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE'

function responseBody(
  quotes: Quote[],
  fetchedAt: number,
  status: AMarketStatus,
  error: string | null = null,
) {
  return {
    quotes,
    count: quotes.length,
    fetchedAt,
    source: 'tdx',
    status,
    error,
  }
}

export async function GET(): Promise<Response> {
  const now = Date.now()
  if (cache && now - cache.at < THROTTLE_MS) {
    return Response.json(
      responseBody(cache.quotes, cache.at, isAShareMarketOpen() ? 'LIVE' : 'STALE'),
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }
  try {
    const quotes = await fetchTdxAllQuotes()
    cache = { at: now, quotes }
    return Response.json(
      responseBody(quotes, now, isAShareMarketOpen(now) ? 'LIVE' : 'STALE'),
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    return Response.json(
      responseBody([], now, 'UNAVAILABLE', error),
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

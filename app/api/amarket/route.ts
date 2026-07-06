// 全市场快照代理：转发 tdxcli-rs serve 的 /allquotes（~5200 只 A股实时）。
// GET /api/amarket → { quotes: Quote[], count, fetchedAt, source: 'tdx' }
// screener / 热力图 / 市场宽度在实盘态消费本路由；serve 不可达返回空（面板回落 fixture）。
// ~3MB 响应，2s 内复用缓存避免多面板并发重复拉全市场。

import { fetchTdxAllQuotes } from '@/lib/tdx-serve'
import type { Quote } from '@/lib/market-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let cache: { at: number; quotes: Quote[] } | null = null
const THROTTLE_MS = 2000

export async function GET(): Promise<Response> {
  const now = Date.now()
  if (cache && now - cache.at < THROTTLE_MS) {
    return Response.json(
      { quotes: cache.quotes, count: cache.quotes.length, fetchedAt: cache.at, source: 'tdx' },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }
  try {
    const quotes = await fetchTdxAllQuotes()
    cache = { at: now, quotes }
    return Response.json(
      { quotes, count: quotes.length, fetchedAt: now, source: 'tdx' },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (e) {
    return Response.json({ quotes: [], count: 0, error: (e as Error).message }, { status: 502 })
  }
}

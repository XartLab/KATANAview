// 历史聚合成交代理（Phase 3.2 历史 Bar Replay 的足迹数据源）。
// GET /api/agg-trades?symbol=BTC-USDT&startTime=<ms>&endTime=<ms>&limit=1000
// → { trades, symbol, status:'LIVE'|'UNAVAILABLE', fetchedAt, source, cursor, truncated, error }
//
// 浏览器只消费本端点；Binance 连接只发生在服务端。命中 MAX_AGG_TRADES 截断时 truncated=true，
// 前端据此诚实标注"足迹不完整"——不截断也要在前端把状态标出来，绝不用 fixture 冒充。

import { fetchAggTradesRange } from '@/lib/historical-klines'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }
const DEFAULT_LIMIT = 1000
const MAX_LIMIT = 1000

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const symbol = url.searchParams.get('symbol')?.trim() ?? ''
  if (!symbol) {
    return Response.json({ error: 'symbol is required' }, { status: 400, headers: noStore })
  }
  const startTime = Number(url.searchParams.get('startTime'))
  const endTime = Number(url.searchParams.get('endTime'))
  if (!Number.isFinite(startTime) || startTime <= 0 || !Number.isFinite(endTime) || endTime <= 0 || startTime > endTime) {
    return Response.json({ error: 'startTime/endTime must be positive epoch ms with startTime <= endTime' }, { status: 400, headers: noStore })
  }
  const rawLimit = url.searchParams.get('limit')
  const limit = rawLimit === null ? DEFAULT_LIMIT : Number(rawLimit)
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return Response.json({ error: `limit must be an integer in [1, ${MAX_LIMIT}]` }, { status: 400, headers: noStore })
  }

  const result = await fetchAggTradesRange({ symbol, startTime, endTime, limit })
  if (result.status === 'UNAVAILABLE') {
    return Response.json(
      {
        trades: [],
        symbol,
        status: 'UNAVAILABLE',
        fetchedAt: result.fetchedAt,
        source: result.source,
        cursor: `${result.source}:unavailable`,
        truncated: false,
        error: result.error ?? 'agg-trades unavailable',
      },
      { status: 502, headers: noStore },
    )
  }
  const last = result.trades[result.trades.length - 1]
  return Response.json(
    {
      trades: result.trades,
      symbol,
      status: 'LIVE',
      fetchedAt: result.fetchedAt,
      source: result.source,
      cursor: last ? `${result.source}:${symbol}:${last.id}` : `${result.source}:${symbol}:empty`,
      truncated: result.truncated,
    },
    { headers: noStore },
  )
}

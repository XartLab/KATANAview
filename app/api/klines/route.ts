// 历史 K 线代理（Phase 3.2 历史 Bar Replay 的数据源之一）。
// GET /api/klines?symbol=BTC-USDT&interval=1m&bars=300&endTime=<ms>
// → { candles, symbol, interval, status:'LIVE'|'UNAVAILABLE', fetchedAt, source, cursor, error }
//
// 浏览器只消费本端点；Binance 连接只发生在服务端（规避 CORS + 集中限流，镜像
// app/api/alternative-data/slices/route.ts 的 provider 模式）。不可达时返回 UNAVAILABLE
// 而非伪造数据——前端把状态标出来，绝不用 fixture 冒充回放结果。

import {
  fetchKlinesRange,
  intervalSpanMs,
  validateReplayInterval,
  type ReplayInterval,
} from '@/lib/historical-klines'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }
const DEFAULT_BARS = 300
const MAX_BARS = 1000

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const symbol = url.searchParams.get('symbol')?.trim() ?? ''
  if (!symbol) {
    return Response.json({ error: 'symbol is required' }, { status: 400, headers: noStore })
  }
  const interval = validateReplayInterval(url.searchParams.get('interval'))
  if (!interval) {
    return Response.json({ error: 'interval must be one of 1m/3m/5m/15m/30m/1h/2h/4h/1d' }, { status: 400, headers: noStore })
  }
  const rawBars = url.searchParams.get('bars')
  const bars = rawBars === null ? DEFAULT_BARS : Number(rawBars)
  if (!Number.isInteger(bars) || bars < 1 || bars > MAX_BARS) {
    return Response.json({ error: `bars must be an integer in [1, ${MAX_BARS}]` }, { status: 400, headers: noStore })
  }
  const rawEnd = url.searchParams.get('endTime')
  const endTime = rawEnd === null ? Date.now() : Number(rawEnd)
  if (!Number.isFinite(endTime) || endTime <= 0) {
    return Response.json({ error: 'endTime must be a positive epoch ms' }, { status: 400, headers: noStore })
  }
  const startTime = endTime - intervalSpanMs(interval as ReplayInterval, bars)

  const result = await fetchKlinesRange({ symbol, interval, startTime, endTime, limit: MAX_BARS })
  if (result.status === 'UNAVAILABLE') {
    return Response.json(
      {
        candles: [],
        symbol,
        interval,
        status: 'UNAVAILABLE',
        fetchedAt: result.fetchedAt,
        source: result.source,
        cursor: `${result.source}:unavailable`,
        error: result.error ?? 'klines unavailable',
      },
      { status: 502, headers: noStore },
    )
  }
  const last = result.candles[result.candles.length - 1]
  return Response.json(
    {
      candles: result.candles,
      symbol,
      interval,
      status: 'LIVE',
      fetchedAt: result.fetchedAt,
      source: result.source,
      cursor: last ? `${result.source}:${symbol}:${last.time}` : `${result.source}:${symbol}:empty`,
    },
    { headers: noStore },
  )
}

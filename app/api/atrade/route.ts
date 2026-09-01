// A股逐笔成交代理：转发 tdxcli-rs serve 的 /trade（真分笔，direction 买卖向）。
// GET /api/atrade?symbol=600519.SS → { ticks: TdxTick[], symbol, source: 'tdx' }
// 上游不可达时保留错误响应；客户端必须展示 ERROR/STALE，不得回落为 fixture 实时数据。

import { fetchTdxTrades } from '@/lib/tdx-serve'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const symbol = (url.searchParams.get('symbol') ?? '').trim()
  if (!symbol) return Response.json({ error: 'missing symbol', ticks: [] }, { status: 400 })
  try {
    const ticks = await fetchTdxTrades(symbol)
    return Response.json({ ticks, symbol, source: 'tdx' }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return Response.json({ ticks: [], symbol, error: (e as Error).message }, { status: 502 })
  }
}

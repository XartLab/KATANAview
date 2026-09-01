import { analyzeNews } from '@/lib/news-analysis'
import type { Timeframe } from '@/lib/market-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const TIMEFRAMES: Timeframe[] = ['1D', '5D', '1M', '1Y']

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const symbol = (url.searchParams.get('symbol') ?? '').trim()
  const timeframe = (url.searchParams.get('timeframe') ?? '1D') as Timeframe
  if (!symbol) return Response.json({ error: 'missing symbol param' }, { status: 400 })
  if (!TIMEFRAMES.includes(timeframe)) return Response.json({ error: 'invalid timeframe' }, { status: 400 })
  return Response.json({ data: analyzeNews(symbol, timeframe) }, { headers: { 'Cache-Control': 'no-store' } })
}

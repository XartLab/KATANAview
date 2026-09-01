import { createBinanceKlineSource } from '@/lib/alternative-data-market'
import { buildAlternativeDataSlice, MAX_SLICE_OBSERVATIONS, parseSlicePlan, type AlternativeDataNewsData } from '@/lib/alternative-data-slice'
import { asAlternativeDataProvider, fetchConfiguredNewsProvider, type NewsProviderResult } from '@/lib/real-news-provider'

function configuredProvider(): 'fixture' | 'offline' | 'binance' {
  const value = process.env.ALTERNATIVE_DATA_PROVIDER?.trim().toLowerCase()
  if (!value || value === 'fixture') return 'fixture'
  if (value === 'offline') return 'offline'
  if (value === 'binance') return 'binance'
  throw new Error('ALTERNATIVE_DATA_PROVIDER must be fixture, offline, or binance')
}

function configuredNews(): boolean {
  const value = process.env.ALTERNATIVE_DATA_NEWS_PROVIDER?.trim().toLowerCase()
  return Boolean(value && value !== 'fixture')
}

function newsMetadata(result: NewsProviderResult, asOf: string): AlternativeDataNewsData {
  if (result.status === 'pass') {
    return {
      status: 'PASS',
      sourceMode: result.envelope.sourceMode,
      provider: result.envelope.provider,
      dataset: result.envelope.dataset,
      observedAt: result.envelope.observedAt,
      sequence: result.envelope.sequence,
      cursor: result.envelope.cursor,
      freshnessSec: result.envelope.freshnessSec,
      asOf: result.envelope.asOf,
    }
  }
  return {
    status: 'UNAVAILABLE',
    sourceMode: 'UNAVAILABLE',
    provider: result.provider,
    dataset: result.dataset,
    observedAt: new Date().toISOString(),
    sequence: [],
    cursor: `${result.provider}:unavailable`,
    freshnessSec: 0,
    asOf,
    error: { message: result.reason },
  }
}


export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MAX_BODY_BYTES = 64_000
const noStore = { 'Cache-Control': 'no-store' }

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text()
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return Response.json({ error: 'request body exceeds limit' }, { status: 413, headers: noStore })
  let body: unknown
  try { body = JSON.parse(raw) } catch { return Response.json({ error: 'invalid JSON' }, { status: 400, headers: noStore }) }
  try {
    const bodyObject = body && typeof body === 'object' && !Array.isArray(body) ? body : null
    const candidate = bodyObject && 'plan' in bodyObject ? bodyObject.plan : body
    const plan = parseSlicePlan(candidate)
    if (plan.maxObservations > MAX_SLICE_OBSERVATIONS) return Response.json({ error: 'maxObservations exceeds limit' }, { status: 413, headers: noStore })
    const mode = configuredProvider()
    if (mode === 'fixture' && !configuredNews()) return Response.json({ data: buildAlternativeDataSlice(plan) }, { headers: noStore })
    const marketPromise = mode === 'binance'
      ? createBinanceKlineSource().fetchCandles({ symbol: plan.instrumentRef.symbol, timeframe: plan.timeframe, asOf: plan.asOf })
      : Promise.resolve(undefined)
    const newsPromise = configuredNews() ? fetchConfiguredNewsProvider(plan) : Promise.resolve(undefined)
    const [marketData, newsResult] = await Promise.all([marketPromise, newsPromise])
    const newsData = newsResult ? newsMetadata(newsResult, plan.asOf) : undefined
    const provider = newsResult ? (() => asAlternativeDataProvider(newsResult)) : (() => [])
    return Response.json({ data: buildAlternativeDataSlice(plan, provider, { marketData, newsData }) }, { headers: noStore })
  } catch (error) {
    const status = error instanceof RangeError ? 413 : 400
    return Response.json({ error: error instanceof Error ? error.message : 'invalid slice plan' }, { status, headers: noStore })
  }
}

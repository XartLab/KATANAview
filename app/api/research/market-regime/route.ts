import { runMarketRegimeAgent } from '@/lib/market-regime-agent'
import type { Quote } from '@/lib/market-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'no-store' }

export async function POST(request: Request): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid JSON' }, { status: 400, headers: noStore })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Response.json({ error: 'request body must be an object' }, { status: 400, headers: noStore })
  }
  const candidate = body as Record<string, unknown>
  if (!Array.isArray(candidate.quotes) || candidate.quotes.length === 0) {
    return Response.json({ error: 'quotes must be a non-empty array' }, { status: 400, headers: noStore })
  }
  const provider = typeof candidate.provider === 'string' ? candidate.provider : 'market snapshot'
  const observedAt = typeof candidate.observedAt === 'string' ? candidate.observedAt : new Date().toISOString()
  const evidenceId = typeof candidate.evidenceId === 'string' ? candidate.evidenceId : `market-regime-${Date.now()}`
  return Response.json(
    runMarketRegimeAgent(candidate.quotes as Quote[], { provider, observedAt, evidenceId }),
    { headers: noStore },
  )
}

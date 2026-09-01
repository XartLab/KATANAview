import { buildAlternativeDataSlice, MAX_SLICE_OBSERVATIONS, parseSlicePlan } from '@/lib/alternative-data-slice'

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
    return Response.json({ data: buildAlternativeDataSlice(plan) }, { headers: noStore })
  } catch (error) {
    const status = error instanceof RangeError ? 413 : 400
    return Response.json({ error: error instanceof Error ? error.message : 'invalid slice plan' }, { status, headers: noStore })
  }
}

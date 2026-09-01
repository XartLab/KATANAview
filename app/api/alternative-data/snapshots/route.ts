import { MAX_SNAPSHOTS, MAX_SNAPSHOT_BYTES, parseAlternativeDataSlice, restoreAlternativeDataSnapshot, serializeAlternativeDataSnapshot } from '@/lib/alternative-data-slice'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'no-store' }
const snapshots = new Map<string, string>()

function errorResponse(error: unknown, fallback: string): Response {
  const status = error instanceof RangeError ? 413 : 400
  return Response.json({ error: error instanceof Error ? error.message : fallback }, { status, headers: noStore })
}

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text()
  if (new TextEncoder().encode(raw).byteLength > MAX_SNAPSHOT_BYTES) return Response.json({ error: 'snapshot request exceeds limit' }, { status: 413, headers: noStore })
  let body: unknown
  try { body = JSON.parse(raw) } catch { return Response.json({ error: 'invalid JSON' }, { status: 400, headers: noStore }) }
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('slice' in body || 'snapshot' in body)) return Response.json({ error: 'slice or snapshot is required' }, { status: 400, headers: noStore })
  try {
    const candidate = 'snapshot' in body ? body.snapshot : body.slice
    const encoded = typeof candidate === 'string' ? candidate : serializeAlternativeDataSnapshot(parseAlternativeDataSlice(candidate))
    const slice = restoreAlternativeDataSnapshot(encoded)
    const snapshotId = `alternative-data-${slice.provenance.resultHash}`
    if (!snapshots.has(snapshotId) && snapshots.size >= MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value ?? '')
    snapshots.set(snapshotId, encoded)
    return Response.json({ data: { snapshotId, resultHash: slice.provenance.resultHash } }, { status: 201, headers: noStore })
  } catch (error) { return errorResponse(error, 'invalid snapshot') }
}

export async function GET(request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get('id')?.trim() ?? ''
  if (!id) return Response.json({ error: 'missing snapshot id' }, { status: 400, headers: noStore })
  const encoded = snapshots.get(id)
  if (!encoded) return Response.json({ error: 'snapshot not found' }, { status: 404, headers: noStore })
  try {
    const slice = restoreAlternativeDataSnapshot(encoded)
    return Response.json({ data: { snapshotId: id, slice } }, { headers: noStore })
  } catch (error) { return errorResponse(error, 'snapshot unavailable') }
}

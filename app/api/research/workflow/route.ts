import { runResearchWorkflow, type ResearchWorkflowRequest } from '@/lib/research-workflow'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'no-store' }

function isRequest(value: unknown): value is ResearchWorkflowRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.symbol === 'string' && candidate.symbol.trim().length > 0
    && typeof candidate.strategyId === 'string' && candidate.strategyId.trim().length > 0
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid JSON' }, { status: 400, headers: noStore })
  }
  if (!isRequest(body)) {
    return Response.json({ error: 'symbol and strategyId are required' }, { status: 400, headers: noStore })
  }
  try {
    const result = await runResearchWorkflow(body)
    return Response.json(result, { status: result.status === 'SUCCEEDED' ? 200 : 422, headers: noStore })
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'research workflow failed' },
      { status: 502, headers: noStore },
    )
  }
}

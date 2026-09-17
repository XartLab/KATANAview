import { z } from 'zod'
import {
  getWorkspaceStatePort,
  RevisionConflictError,
  WorkspaceStateNotInitializedError,
} from '@/lib/agent-first/workspace-state-port'
import { l0StateSchema } from '@/lib/agent-first/l0-schema'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }
const putBodySchema = z
  .object({
    expectedRevision: z.number().int().nonnegative().optional(),
    snapshot: l0StateSchema,
  })
  .strict()

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: noStore })
}

export async function GET(): Promise<Response> {
  try {
    const port = getWorkspaceStatePort()
    return json({ revision: port.revision(), snapshot: port.snapshot() })
  } catch (error) {
    if (error instanceof WorkspaceStateNotInitializedError) return json({ error: 'no-workspace-state' }, 404)
    throw error
  }
}

export async function PUT(request: Request): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(
      {
        error: 'invalid-workspace-state',
        issues: [{ code: 'invalid_json', path: [], message: 'Request body must be valid JSON' }],
      },
      400,
    )
  }

  const parsed = putBodySchema.safeParse(body)
  if (!parsed.success) return json({ error: 'invalid-workspace-state', issues: parsed.error.issues }, 400)

  try {
    const port = getWorkspaceStatePort()
    return json(port.replace(parsed.data.snapshot, parsed.data.expectedRevision))
  } catch (error) {
    if (error instanceof RevisionConflictError) {
      return json(
        {
          error: 'revision-conflict',
          expectedRevision: error.expectedRevision,
          actualRevision: error.actualRevision,
        },
        409,
      )
    }
    throw error
  }
}

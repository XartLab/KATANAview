import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RevisionConflictError,
  WorkspaceStateNotInitializedError,
  type WorkspaceStatePort,
} from '@/lib/agent-first/workspace-state-port'
import type * as WorkspaceStatePortModule from '@/lib/agent-first/workspace-state-port'

type L0State = Parameters<WorkspaceStatePort['replace']>[0]

const mocks = vi.hoisted(() => ({
  port: {
    snapshot: vi.fn(),
    replace: vi.fn(),
    revision: vi.fn(),
  },
}))

vi.mock('@/lib/agent-first/workspace-state-port', async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceStatePortModule>()
  return { ...actual, getWorkspaceStatePort: () => mocks.port }
})

import { GET, PUT } from './route'

const snapshot: L0State = {
  schemaVersion: 1,
  capturedAt: 1,
  activeWorkspaceId: 'ws-1',
  workspaces: [
    {
      id: 'ws-1',
      name: 'Primary',
      panelInstances: [],
      containers: [],
      groupQuotes: {
        A: { code: 'AAPL', venue: 'unknown' },
        B: { code: 'BTC-USDT', venue: 'BINANCE' },
        C: { code: '600519.SS', venue: 'SSE' },
        D: { code: '830799.BJ', venue: 'BSE' },
      },
    },
  ],
  feedConnection: { mode: 'LIVE', quality: 'LIVE', replay: false },
  replaySession: null,
  tradingLock: { locked: true },
}

function request(body: unknown): Request {
  return new Request('http://localhost/api/workspace/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('/api/workspace/state', () => {
  it('returns 404 when no workspace state exists', async () => {
    mocks.port.revision.mockReturnValue(0)
    mocks.port.snapshot.mockImplementation(() => {
      throw new WorkspaceStateNotInitializedError()
    })

    const response = await GET()
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toEqual({ error: 'no-workspace-state' })
  })

  it('returns zod issues for an invalid PUT body', async () => {
    const response = await PUT(request({ snapshot: { schemaVersion: 1 } }))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.error).toBe('invalid-workspace-state')
    expect(body.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: ['snapshot', 'capturedAt'] })]))
    expect(mocks.port.replace).not.toHaveBeenCalled()
  })

  it('returns 409 for a stale expected revision', async () => {
    mocks.port.replace.mockImplementation(() => {
      throw new RevisionConflictError(4, 5)
    })

    const response = await PUT(request({ expectedRevision: 4, snapshot }))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({
      error: 'revision-conflict',
      expectedRevision: 4,
      actualRevision: 5,
    })
  })

  it('round-trips a snapshot through PUT and GET', async () => {
    mocks.port.replace.mockReturnValue({ revision: 1 })
    mocks.port.revision.mockReturnValue(1)
    mocks.port.snapshot.mockReturnValue(snapshot)

    const putResponse = await PUT(request({ snapshot }))
    const getResponse = await GET()

    expect(putResponse.status).toBe(200)
    await expect(putResponse.json()).resolves.toEqual({ revision: 1 })
    expect(getResponse.status).toBe(200)
    await expect(getResponse.json()).resolves.toEqual({ revision: 1, snapshot })
    expect(mocks.port.replace).toHaveBeenCalledWith(snapshot, undefined)
  })
})

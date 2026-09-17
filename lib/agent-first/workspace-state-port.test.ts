import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createMemoryWorkspaceStatePort,
  createSqliteWorkspaceStatePort,
  RevisionConflictError,
  WorkspaceStateNotInitializedError,
  type WorkspaceStatePort,
} from './workspace-state-port'

type L0State = Parameters<WorkspaceStatePort['replace']>[0]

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

const implementations: Array<[string, () => WorkspaceStatePort]> = [
  ['memory', () => createMemoryWorkspaceStatePort()],
  [
    'sqlite',
    () => {
      const directory = mkdtempSync(join(tmpdir(), 'katanaview-workspace-state-'))
      return createSqliteWorkspaceStatePort(join(directory, 'workspace-state.sqlite'))
    },
  ],
]

describe.each(implementations)('%s workspace state port', (_name, createPort) => {
  it('starts uninitialized at revision zero', () => {
    const port = createPort()

    expect(port.revision()).toBe(0)
    expect(() => port.snapshot()).toThrow(WorkspaceStateNotInitializedError)
  })

  it('stores snapshots and advances revisions monotonically', () => {
    const port = createPort()
    const first = port.replace(snapshot)
    const secondSnapshot = structuredClone(snapshot)
    secondSnapshot.capturedAt = 2
    const second = port.replace(secondSnapshot, first.revision)

    expect(first.revision).toBe(1)
    expect(second.revision).toBe(2)
    expect(port.revision()).toBe(2)
    expect(port.snapshot()).toEqual(secondSnapshot)
  })

  it('rejects compare-and-set revision conflicts without changing state', () => {
    const port = createPort()
    port.replace(snapshot)

    expect(() => port.replace(snapshot, 0)).toThrow(RevisionConflictError)
    expect(port.revision()).toBe(1)
    expect(port.snapshot()).toEqual(snapshot)
  })

  it('rejects invalid snapshots before changing revision', () => {
    const port = createPort()
    const invalid = { ...snapshot, schemaVersion: 2 } as never

    expect(() => port.replace(invalid)).toThrow()
    expect(port.revision()).toBe(0)
    expect(() => port.snapshot()).toThrow(WorkspaceStateNotInitializedError)
  })
  it('keeps compare-and-set revisions coherent across two ports', () => {
    const directory = mkdtempSync(join(tmpdir(), 'katanaview-workspace-state-shared-'))
    const dbPath = join(directory, 'workspace-state.sqlite')
    const firstPort = createSqliteWorkspaceStatePort(dbPath)
    const secondPort = createSqliteWorkspaceStatePort(dbPath)

    const first = firstPort.replace(snapshot)
    const nextSnapshot = structuredClone(snapshot)
    nextSnapshot.capturedAt = 2
    const second = firstPort.replace(nextSnapshot, first.revision)

    expect(() => secondPort.replace(snapshot, first.revision)).toThrow(RevisionConflictError)
    expect(secondPort.revision()).toBe(second.revision)
    expect(secondPort.snapshot()).toEqual(nextSnapshot)
  })
})

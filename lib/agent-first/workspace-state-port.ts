import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { l0StateSchema, type L0State } from './l0-schema'
export type WorkspaceStatePort = {
  snapshot(): L0State
  replace(next: L0State, expectedRevision?: number): { revision: number }
  revision(): number
}

export class RevisionConflictError extends Error {
  readonly expectedRevision: number
  readonly actualRevision: number

  constructor(expectedRevision: number, actualRevision: number) {
    super('Workspace state revision conflict: expected ' + expectedRevision + ', actual ' + actualRevision)
    this.name = 'RevisionConflictError'
    this.expectedRevision = expectedRevision
    this.actualRevision = actualRevision
  }
}

export class WorkspaceStateNotInitializedError extends Error {
  constructor() {
    super('Workspace state has not been initialized')
    this.name = 'WorkspaceStateNotInitializedError'
  }
}

const DEFAULT_WORKSPACE_DB_PATH = 'data/workspace-state.sqlite'

type StateRow = {
  revision: number
  snapshot: string
}

function assertRevision(expectedRevision: number | undefined, actualRevision: number): void {
  if (expectedRevision !== undefined && expectedRevision !== actualRevision) {
    throw new RevisionConflictError(expectedRevision, actualRevision)
  }
}

export function createSqliteWorkspaceStatePort(dbPath: string): WorkspaceStatePort {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new Database(dbPath, { timeout: 5000 })
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      revision INTEGER NOT NULL,
      snapshot TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `)

  const readRow = db.prepare('SELECT revision, snapshot FROM workspace_state WHERE id = 1')
  const writeRow = db.prepare(`
    INSERT INTO workspace_state (id, revision, snapshot, updated_at)
    VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      revision = excluded.revision,
      snapshot = excluded.snapshot,
      updated_at = excluded.updated_at
  `)
  const replaceRow = db.transaction((serialized: string, expectedRevision: number | undefined) => {
    const row = readRow.get() as StateRow | undefined
    const currentRevision = row?.revision ?? 0
    assertRevision(expectedRevision, currentRevision)
    const nextRevision = currentRevision + 1
    writeRow.run(nextRevision, serialized, Date.now())
    return { revision: nextRevision }
  }).immediate

  return {
    snapshot() {
      const row = readRow.get() as StateRow | undefined
      if (!row) throw new WorkspaceStateNotInitializedError()
      try {
        return l0StateSchema.parse(JSON.parse(row.snapshot))
      } catch (error) {
        throw new Error('Stored workspace state is invalid', { cause: error })
      }
    },
    replace(next, expectedRevision) {
      const parsed = l0StateSchema.parse(next)
      // tradingLock is only a projection here; Execution Gateway remains authoritative.
      return replaceRow(JSON.stringify(parsed), expectedRevision)
    },
    revision() {
      const row = readRow.get() as Pick<StateRow, 'revision'> | undefined
      return row?.revision ?? 0
    },
  }
}

export function createMemoryWorkspaceStatePort(initial?: L0State): WorkspaceStatePort {
  let state = initial === undefined ? null : l0StateSchema.parse(initial)
  let currentRevision = 0

  return {
    snapshot() {
      if (state === null) throw new WorkspaceStateNotInitializedError()
      return l0StateSchema.parse(state)
    },
    replace(next, expectedRevision) {
      const parsed = l0StateSchema.parse(next)
      assertRevision(expectedRevision, currentRevision)
      state = parsed
      currentRevision += 1
      return { revision: currentRevision }
    },
    revision() {
      return currentRevision
    },
  }
}

let singleton: WorkspaceStatePort | null = null

export function getWorkspaceStatePort(): WorkspaceStatePort {
  const configuredPath = process['env']['KATANA_WORKSPACE_DB']
  singleton ??= createSqliteWorkspaceStatePort(typeof configuredPath === 'string' ? configuredPath : DEFAULT_WORKSPACE_DB_PATH)
  return singleton
}

import type { TradingOrderDryRun, TradingOrderMode } from './trading-order'

export type IdempotencyRecord = {
  actorId: string
  mode: TradingOrderMode
  idempotencyKey: string
  fingerprint: string
  result: TradingOrderDryRun
  createdAt: string
}

export interface TradingOrderRepository {
  getIdempotency: (actorId: string, mode: TradingOrderMode, idempotencyKey: string) => Promise<IdempotencyRecord | null>
  putIdempotency: (record: IdempotencyRecord) => Promise<void>
  clear: () => Promise<void>
}

/** Explicitly test-only; production routes must inject a durable adapter. */
export function createInMemoryTestOrderRepository(): TradingOrderRepository {
  const records = new Map<string, IdempotencyRecord>()
  const keyFor = (actorId: string, mode: TradingOrderMode, key: string) => `${actorId}:${mode}:${key}`
  return {
    async getIdempotency(actorId, mode, idempotencyKey) {
      return records.get(keyFor(actorId, mode, idempotencyKey)) ?? null
    },
    async putIdempotency(record) {
      records.set(keyFor(record.actorId, record.mode, record.idempotencyKey), record)
    },
    async clear() { records.clear() },
  }
}

export type SqlDialect = 'sqlite' | 'postgres'
export type SqlQueryResult = { rows: readonly Record<string, unknown>[] }
export type SqlExecutor = (sql: string, parameters?: readonly unknown[]) => Promise<SqlQueryResult>

export type SqlOrderRepositoryOptions = {
  dialect?: SqlDialect
}

function parameter(i: number, dialect: SqlDialect): string {
  return dialect === 'postgres' ? `$${i}` : '?'
}

/**
 * Adapter for an existing SQLite/Postgres driver. No driver is bundled here;
 * callers must supply a real parameterized executor and transaction boundary.
 */
export function createSqlOrderRepository(query: SqlExecutor, options: SqlOrderRepositoryOptions = {}): TradingOrderRepository {
  const dialect = options.dialect ?? 'sqlite'
  const placeholders = [1, 2, 3, 4, 5, 6].map((i) => parameter(i, dialect))
  let initialized: Promise<void> | undefined
  const init = () => initialized ??= query(`CREATE TABLE IF NOT EXISTS trading_order_idempotency (
    actor_id TEXT NOT NULL, mode TEXT NOT NULL, idempotency_key TEXT NOT NULL,
    fingerprint TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (actor_id, mode, idempotency_key)
  )`).then(() => undefined)
  return {
    async getIdempotency(actorId, mode, idempotencyKey) {
      await init()
      const result = await query(`SELECT actor_id, mode, idempotency_key, fingerprint, result_json, created_at FROM trading_order_idempotency WHERE actor_id = ${placeholders[0]} AND mode = ${placeholders[1]} AND idempotency_key = ${placeholders[2]}`, [actorId, mode, idempotencyKey])
      const row = result.rows[0]
      if (!row) return null
      return { actorId: String(row.actor_id), mode: row.mode as TradingOrderMode, idempotencyKey: String(row.idempotency_key), fingerprint: String(row.fingerprint), result: JSON.parse(String(row.result_json)) as TradingOrderDryRun, createdAt: String(row.created_at) }
    },
    async putIdempotency(record) {
      await init()
      await query(`INSERT INTO trading_order_idempotency (actor_id, mode, idempotency_key, fingerprint, result_json, created_at) VALUES (${placeholders.join(', ')})`, [record.actorId, record.mode, record.idempotencyKey, record.fingerprint, JSON.stringify(record.result), record.createdAt])
    },
    async clear() {
      await init()
      await query('DELETE FROM trading_order_idempotency')
    },
  }
}

export function createUnavailableOrderRepository(): TradingOrderRepository {
  const unavailable = async (): Promise<never> => { throw new Error('order persistence is not configured') }
  return { getIdempotency: unavailable, putIdempotency: unavailable, clear: unavailable }
}

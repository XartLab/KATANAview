import { describe, expect, it } from 'vitest'
import { createSqlOrderRepository, type SqlQueryResult } from './trading-order-repository'

const result = (rows: readonly Record<string, unknown>[] = []): SqlQueryResult => ({ rows })

describe('trading order persistence adapter', () => {
  it('uses parameterized SQLite statements and round-trips idempotency records', async () => {
    const calls: Array<{ sql: string; parameters?: readonly unknown[] }> = []
    const query = async (sql: string, parameters?: readonly unknown[]) => {
      calls.push({ sql, parameters })
      if (sql.startsWith('SELECT')) return result([{
        actor_id: 'actor', mode: 'paper', idempotency_key: 'key', fingerprint: 'fp',
        result_json: JSON.stringify({ status: 'dry_run', mode: 'paper', clientOrderId: 'client', idempotent: false, simulation: { simulationId: 'sim', status: 'admitted_for_simulation', mode: 'paper', clientOrderId: 'client' }, audit: { actorId: 'actor', requestId: 'request', idempotencyKey: 'key' } }),
        created_at: '2026-01-01T00:00:00.000Z',
      }])
      return result()
    }
    const repository = createSqlOrderRepository(query)
    await repository.putIdempotency({ actorId: 'actor', mode: 'paper', idempotencyKey: 'key', fingerprint: 'fp', result: {} as never, createdAt: '2026-01-01T00:00:00.000Z' })
    const record = await repository.getIdempotency('actor', 'paper', 'key')
    expect(record?.fingerprint).toBe('fp')
    expect(calls.find((call) => call.sql.startsWith('INSERT'))?.parameters).toHaveLength(6)
    expect(calls.find((call) => call.sql.startsWith('SELECT'))?.sql).toContain('actor_id = ?')
  })

  it('renders PostgreSQL placeholders without interpolating values', async () => {
    const statements: string[] = []
    const repository = createSqlOrderRepository(async (sql) => { statements.push(sql); return result() }, { dialect: 'postgres' })
    await repository.getIdempotency('actor', 'paper', 'key')
    expect(statements.find((sql) => sql.startsWith('SELECT'))).toContain('actor_id = $1 AND mode = $2 AND idempotency_key = $3')
  })
})

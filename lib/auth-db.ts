import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { AUTH_TABLE_DDL, authSchema } from '@/lib/auth-schema'

function createAuthDatabase() {
  const sqlitePath = process.env.KATANA_AUTH_DB_PATH ?? ':memory:'
  const sqlite = new Database(sqlitePath)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema: authSchema })
  // 幂等建表：adapter 只校验声明的 schema，真实表缺失会在查询时才炸。
  for (const statement of AUTH_TABLE_DDL) db.run(statement)
  return db
}

const db = createAuthDatabase()

export { db }
export type AuthDatabase = ReturnType<typeof createAuthDatabase>

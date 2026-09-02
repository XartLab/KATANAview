import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'

function createAuthDatabase() {
  const sqlitePath = process.env.KATANA_AUTH_DB_PATH ?? ':memory:'
  const sqlite = new Database(sqlitePath)
  sqlite.pragma('journal_mode = WAL')
  return drizzle(sqlite)
}

const db = createAuthDatabase()

export { db }
export type AuthDatabase = ReturnType<typeof createAuthDatabase>

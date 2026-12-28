// SPDX-License-Identifier: AGPL-3.0-only
// 交易模块的存储（决策记录 0029 第 7 节）：SQLite，Node 内置的 node:sqlite（无原生依赖，不用为 Electron 重编；
// Electron 44.5.1 内置的 Node 24.21.0 里 DatabaseSync 能载入，主进程和 utilityProcess 里都冒烟过，见 0029 的落地记录）。
// 只有这个文件引入 node:sqlite（依赖规则 service-sqlite-only-in-store）。
//
// 表（PR2 定稿，schema 版本 1）：
//   meta(key, value)                 schema 版本、台账格式版本、台账的 rev
//   kv(key, value)                   全局交易锁、交易锁的谁与何时、风控存储（限额、待生效的放宽、越限锁、触发历史，整份 JSON，格式版本在里面）
//   ledger_<kind>(key, rev, deleted_at, json)   台账十三类记录各一张表，带 rev 与墓碑（同 0014 的形状）；rev 上有索引，读增量用
//   pending(id, seq, state, submitted_at, json)  待确认订单队列
//   inflight(order_id, account_id, venue, sent_at, status)  在途订单：sending 发出去还没回话，unverified 重启后确认没有回话（待核实）
//   intents(cid, op, params, state, result, created_at)     cid 去重表，留 24 小时；state 是 started（事务 1 提交了，结果还没写）或 done
// 开库：WAL，synchronous=FULL（提交前同步落盘），locking_mode=EXCLUSIVE——同一个数据目录只许一个服务进程启用交易模块：
// 第二个进程开不了库（database is locked），交易模块不启用；进程死了（包括被强杀）系统自动放锁，不会留下陈旧的锁文件要去判断。
// 读不出来（不是库、损坏、schema 对不上、台账格式对不上）：不覆盖原文件，交易模块进入 unreadable，换一个内存库占位。
// 一个命令的写入分两个事务（先落盘再发出）：事务 1 写台账委托、在途记录、风控状态，commitPoint 提交；发给场所；事务 2 写结果、清在途。

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import {
  LEDGER_FORMAT,
  RECORD_KINDS,
  emptyRecords,
  type Changes,
  type LedgerPort,
  type LedgerRecords,
  type PortLoad,
  type RecordKind,
} from '@katanaview/ledger'
import type { Message } from '@katanaview/market/wire/message'
import { parseJsonUnknown } from '../safe-json.ts'

export const SCHEMA_VERSION = 1
/** cid 去重表留多久。 */
export const INTENT_TTL_MS = 24 * 3600_000

export type StoreState = 'ok' | 'unreadable' | 'disabled'
export type StoreStatus = { state: StoreState; reasons: Message[] }

export type InflightRow = {
  orderId: string
  accountId: string
  venue: string
  sentAt: number
  status: 'sending' | 'unverified'
}
export type IntentRow = {
  cid: string
  op: string
  params: string
  state: 'started' | 'done'
  result: string | null
  createdAt: number
}

/** 存储读不出来时 kv 返回给网关的内容：既不是 0 也不是 1、也解析不出风控 JSON，网关据此按锁着、风控不可读处理，不当作没设过。 */
export const UNREADABLE = '\u0000unreadable'

export type TradingStore = {
  status(): StoreStatus
  /** 把一组写入放进一个事务（BEGIN IMMEDIATE）；已经在事务里就直接跑。抛错整个回滚。 */
  transaction<T>(run: () => T): T
  /** 提交到现在的事务并接着开一个新的（订单先落盘再发出）；不在事务里什么也不做。 */
  commitPoint(): void
  /** 网关的 storage 端口（同步）：读写出错就把存储标成 unreadable，之后所有读都回 UNREADABLE，网关按锁着处理。 */
  kv: { getItem(key: string): string | null; setItem(key: string, value: string): void }
  ledgerPort: LedgerPort
  pending: { load(): unknown[]; save(items: readonly { id: string; state: string; submittedAt: number }[]): void }
  inflight: {
    begin(rows: readonly { orderId: string; accountId: string; venue: string }[], at: number): void
    end(ids: readonly string[]): void
    /** 启动时：发出去还没回话的全部标成待核实，返回所有待核实的。 */
    markUnverified(): InflightRow[]
    /** 运行中：这几张发出去没有回话，标成待核实（#407 第 4 条）。 */
    markUnverifiedIds(ids: readonly string[]): void
    list(): InflightRow[]
  }
  intents: {
    get(cid: string): IntentRow | null
    start(cid: string, op: string, params: string, at: number): void
    finish(cid: string, result: string): void
    prune(before: number): void
  }
  /** 台账里 rev 大于给定值的记录（含墓碑），带 kind；读增量与 ledger.watch 用。 */
  since(rev: number): { records: { kind: RecordKind; record: Record<string, unknown> }[]; rev: number }
  /** 标记存储出了问题（运行中的 I/O 错误、内部错误）：之后按 unreadable 处理。 */
  fault(reason: Message): void
  close(): void
}

const keyOf = (kind: RecordKind, record: object): string =>
  kind === 'instruments' ? (record as { ref: string }).ref : (record as { id: string }).id

type Open = { db: DatabaseSync; status: StoreStatus }

function openDatabase(path: string): Open {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout=0')
    if (path !== ':memory:') {
      // 先独占，再进 WAL：独占锁在第一次访问库文件时拿到，第二个进程在这里就开不了
      db.exec('PRAGMA locking_mode=EXCLUSIVE')
      db.exec('PRAGMA journal_mode=WAL')
    }
    db.exec('PRAGMA synchronous=FULL')
    const check = db.prepare('PRAGMA quick_check').all() as { quick_check: string }[]
    if (check.length !== 1 || check[0].quick_check !== 'ok')
      throw new Error(`库文件检查没通过：${JSON.stringify(check).slice(0, 200)}`)
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID')
      const row = db.prepare("SELECT value FROM meta WHERE key='schema'").get() as { value: string } | undefined
      if (row !== undefined && row.value !== String(SCHEMA_VERSION)) {
        db.exec('ROLLBACK')
        db.close()
        throw new Error(`库的 schema 版本是 ${row.value}，这份代码认 ${SCHEMA_VERSION}`)
      }
      db.exec('CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID')
      for (const kind of RECORD_KINDS) {
        db.exec(
          `CREATE TABLE IF NOT EXISTS ledger_${kind}(key TEXT PRIMARY KEY, rev INTEGER NOT NULL, deleted_at INTEGER, json TEXT NOT NULL) WITHOUT ROWID`,
        )
        db.exec(`CREATE INDEX IF NOT EXISTS ledger_${kind}_rev ON ledger_${kind}(rev)`)
      }
      db.exec(
        'CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY, seq INTEGER NOT NULL, state TEXT NOT NULL, submitted_at INTEGER NOT NULL, json TEXT NOT NULL) WITHOUT ROWID',
      )
      db.exec(
        "CREATE TABLE IF NOT EXISTS inflight(order_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, venue TEXT NOT NULL, sent_at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('sending','unverified'))) WITHOUT ROWID",
      )
      db.exec(
        "CREATE TABLE IF NOT EXISTS intents(cid TEXT PRIMARY KEY, op TEXT NOT NULL, params TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('started','done')), result TEXT, created_at INTEGER NOT NULL) WITHOUT ROWID",
      )
      db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema', ?)").run(String(SCHEMA_VERSION))
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* 已经回滚了 */
      }
      throw error
    }
  } catch (error) {
    try {
      db.close()
    } catch {
      /* 已经关了 */
    }
    throw error
  }
  return { db, status: { state: 'ok', reasons: [] } }
}

export function openTradingStore(options: { path: string }): TradingStore {
  let opened: Open
  try {
    opened = openDatabase(options.path)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const busy = /locked|busy/i.test(message)
    // 不覆盖原文件：换一个内存库占位，交易模块据 status 不启用 / 只读
    const placeholder = openDatabase(':memory:')
    opened = {
      db: placeholder.db,
      status: busy
        ? {
            state: 'disabled',
            reasons: [
              /*i18n*/ {
                id: 'service.trading.store.busy',
                message: '另一个服务进程占着这个数据目录，这个进程不启用交易模块',
              },
            ],
          }
        : {
            state: 'unreadable',
            reasons: [
              /*i18n*/ {
                id: 'service.trading.store.unreadable',
                message: '交易库读不出来：{detail}',
                values: { detail: message },
              },
            ],
          },
    }
  }
  const { db } = opened
  const status: StoreStatus = opened.status
  let depth = 0
  let closed = false

  const fault = (reason: Message) => {
    if (status.state === 'ok') status.state = 'unreadable'
    if (!status.reasons.some((item) => JSON.stringify(item) === JSON.stringify(reason))) status.reasons.push(reason)
  }

  const exec = (sql: string) => db.exec(sql)
  function transaction<T>(run: () => T): T {
    if (depth > 0) return run()
    exec('BEGIN IMMEDIATE')
    depth = 1
    try {
      const value = run()
      exec('COMMIT')
      depth = 0
      return value
    } catch (error) {
      depth = 0
      try {
        exec('ROLLBACK')
      } catch {
        /* 事务已经没了（COMMIT 本身失败） */
      }
      announceRollback()
      throw error
    }
  }
  const rollbackListeners = new Set<(loaded: PortLoad) => void>()
  /** 外层事务回滚了：把库里现在的样子告诉台账，它同步落盘时已经并进内存的改动要跟着撤掉。 */
  function announceRollback() {
    if (rollbackListeners.size === 0) return
    try {
      const loaded = loadNow()
      for (const listener of rollbackListeners) listener(loaded)
    } catch (error) {
      fault(
        /*i18n*/ {
          id: 'service.trading.store.rollbackUnreadable',
          message: '回滚后台账读不出来：{detail}',
          values: { detail: String(error) },
        },
      )
    }
  }
  function commitPoint() {
    if (depth === 0) return
    exec('COMMIT')
    exec('BEGIN IMMEDIATE')
  }

  const cache = new Map<string, StatementSync>()
  const sql = (text: string): StatementSync => {
    let statement = cache.get(text)
    if (!statement) cache.set(text, (statement = db.prepare(text)))
    return statement
  }

  // ---- kv ----
  const kv: TradingStore['kv'] = {
    getItem(key) {
      if (status.state !== 'ok') return UNREADABLE
      try {
        const row = sql('SELECT value FROM kv WHERE key=?').get(key) as { value: string } | undefined
        return row === undefined ? null : row.value
      } catch (error) {
        fault(
          /*i18n*/ {
            id: 'service.trading.store.kvRead',
            message: 'kv 读不出来：{detail}',
            values: { detail: String(error) },
          },
        )
        return UNREADABLE
      }
    },
    setItem(key, value) {
      if (status.state !== 'ok') throw new Error('交易存储读不出来，不写')
      try {
        sql('INSERT INTO kv(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(
          key,
          value,
        )
      } catch (error) {
        fault(
          /*i18n*/ {
            id: 'service.trading.store.kvWrite',
            message: 'kv 写不进去：{detail}',
            values: { detail: String(error) },
          },
        )
        throw error
      }
    },
  }

  // ---- 台账的存储端口 ----
  const metaGet = (key: string): string | null => {
    const row = sql('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | undefined
    return row === undefined ? null : row.value
  }
  const metaSet = (key: string, value: string) =>
    void sql('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(
      key,
      value,
    )

  function readRecords(withTombstones: boolean, from = -1): { kind: RecordKind; record: Record<string, unknown> }[] {
    const out: { kind: RecordKind; record: Record<string, unknown> }[] = []
    for (const kind of RECORD_KINDS) {
      const rows = sql(
        `SELECT json FROM ledger_${kind} WHERE rev > ? ${withTombstones ? '' : 'AND deleted_at IS NULL'} ORDER BY rev`,
      ).all(from) as { json: string }[]
      for (const row of rows) out.push({ kind, record: parseJsonUnknown(row.json) as Record<string, unknown> })
    }
    return out
  }
  const currentRev = (): number => Number(metaGet('ledger_rev') ?? '0')
  const currentFormat = (): number | null => {
    const value = metaGet('ledger_format')
    return value === null ? null : Number(value)
  }

  function commitSync(changes: Changes): { firstRev: number; lastRev: number } {
    return transaction(() => {
      let rev = currentRev()
      const firstRev = rev + 1
      for (const kind of RECORD_KINDS) {
        for (const record of (changes[kind] ?? []) as { rev: number; deletedAt?: number | null }[]) {
          rev += 1
          record.rev = rev
          sql(
            `INSERT INTO ledger_${kind}(key, rev, deleted_at, json) VALUES (?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET rev=excluded.rev, deleted_at=excluded.deleted_at, json=excluded.json`,
          ).run(keyOf(kind, record), rev, record.deletedAt ?? null, JSON.stringify(record))
        }
      }
      metaSet('ledger_rev', String(rev))
      metaSet('ledger_format', String(LEDGER_FORMAT))
      return { firstRev, lastRev: rev }
    })
  }

  const asRecords = (rows: { kind: RecordKind; record: Record<string, unknown> }[]): LedgerRecords => {
    const records = emptyRecords()
    for (const { kind, record } of rows) (records[kind] as unknown[]).push(record)
    return records
  }
  function loadNow(): PortLoad {
    const format = currentFormat()
    // 格式对不上不读记录（台账进入只读，网关的写入都被拒）
    return {
      format,
      records: format === LEDGER_FORMAT || format === null ? asRecords(readRecords(false)) : emptyRecords(),
      rev: currentRev(),
    }
  }
  const ledgerPort: LedgerPort = {
    load: () => Promise.resolve(loadNow()),
    onRollback: (listener) => {
      rollbackListeners.add(listener)
    },
    commit: (changes) => {
      try {
        return Promise.resolve(commitSync(changes))
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    },
    commitSync,
    dump: () => Promise.resolve({ format: currentFormat(), records: asRecords(readRecords(false)), rev: currentRev() }),
    since: (from) => {
      const changes: Changes = {}
      for (const { kind, record } of readRecords(true, from)) {
        const list = (changes[kind] ?? []) as unknown[]
        list.push(record)
        ;(changes as Record<RecordKind, unknown[]>)[kind] = list
      }
      return Promise.resolve({ changes, rev: currentRev() })
    },
    reset: () => {
      transaction(() => {
        for (const kind of RECORD_KINDS) exec(`DELETE FROM ledger_${kind}`)
        metaSet('ledger_rev', '0')
        metaSet('ledger_format', String(LEDGER_FORMAT))
      })
      return Promise.resolve()
    },
    close: () => {},
  }

  return {
    status: () => ({ state: status.state, reasons: [...status.reasons] }),
    transaction,
    commitPoint,
    kv,
    ledgerPort,
    pending: {
      load: () => {
        const rows = sql('SELECT json FROM pending ORDER BY seq').all() as { json: string }[]
        return rows.map((row) => parseJsonUnknown(row.json))
      },
      save: (items) =>
        transaction(() => {
          exec('DELETE FROM pending')
          const insert = sql('INSERT INTO pending(id, seq, state, submitted_at, json) VALUES (?, ?, ?, ?, ?)')
          items.forEach(
            (item, index) => void insert.run(item.id, index, item.state, item.submittedAt, JSON.stringify(item)),
          )
        }),
    },
    inflight: {
      begin: (rows, at) =>
        transaction(() => {
          const insert = sql(
            "INSERT INTO inflight(order_id, account_id, venue, sent_at, status) VALUES (?, ?, ?, ?, 'sending') ON CONFLICT(order_id) DO NOTHING",
          )
          for (const row of rows) insert.run(row.orderId, row.accountId, row.venue, at)
        }),
      end: (ids) =>
        transaction(() => {
          const remove = sql('DELETE FROM inflight WHERE order_id=?')
          for (const id of ids) remove.run(id)
        }),
      markUnverified() {
        transaction(() => exec("UPDATE inflight SET status='unverified' WHERE status='sending'"))
        return this.list()
      },
      markUnverifiedIds: (ids) =>
        transaction(() => {
          const mark = sql("UPDATE inflight SET status='unverified' WHERE order_id=?")
          for (const id of ids) mark.run(id)
        }),
      list: () =>
        (
          sql('SELECT order_id, account_id, venue, sent_at, status FROM inflight ORDER BY sent_at, order_id').all() as {
            order_id: string
            account_id: string
            venue: string
            sent_at: number
            status: 'sending' | 'unverified'
          }[]
        ).map((row) => ({
          orderId: row.order_id,
          accountId: row.account_id,
          venue: row.venue,
          sentAt: row.sent_at,
          status: row.status,
        })),
    },
    intents: {
      get(cid) {
        const row = sql('SELECT cid, op, params, state, result, created_at FROM intents WHERE cid=?').get(cid) as
          | {
              cid: string
              op: string
              params: string
              state: 'started' | 'done'
              result: string | null
              created_at: number
            }
          | undefined
        return row === undefined
          ? null
          : {
              cid: row.cid,
              op: row.op,
              params: row.params,
              state: row.state,
              result: row.result,
              createdAt: row.created_at,
            }
      },
      start: (cid, op, params, at) =>
        void sql(
          "INSERT INTO intents(cid, op, params, state, result, created_at) VALUES (?, ?, ?, 'started', NULL, ?)",
        ).run(cid, op, params, at),
      finish: (cid, result) => void sql("UPDATE intents SET state='done', result=? WHERE cid=?").run(result, cid),
      prune: (before) => void sql('DELETE FROM intents WHERE created_at < ?').run(before),
    },
    since: (from) => ({ records: readRecords(true, from), rev: currentRev() }),
    fault,
    close() {
      if (closed) return
      closed = true
      try {
        if (depth > 0) exec('ROLLBACK')
      } catch {
        /* 关的时候不抛 */
      }
      depth = 0
      db.close()
    },
  }
}

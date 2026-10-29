// SPDX-License-Identifier: AGPL-3.0-only
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import {
  TOMBSTONE_TTL,
  type LedgerPort,
  emptyRecords,
  LEDGER_FORMAT,
  RECORD_KINDS,
  type Account,
  type Batch,
  type Cashflow,
  type Changes,
  type AccountSnapshot,
  type InstrumentSpec,
  type Intent,
  type Order,
  type Playbook,
  type ReconcileRun,
  type RecordKind,
  type StrategyVersion,
  type Tag,
  type Trade,
  type TripReview,
} from '@katanaview/ledger'

// IndexedDB 存储（idb 8.0.3：对 IndexedDB 的薄薄一层 Promise 包装，事务仍由我们掌控；选型比较见决策记录 0014）。
// 库名 katana.console.ledger；每个对象仓库都有 rev 索引（读增量用）；trades 另有 [账户, 去重键] 的唯一索引，墓碑的去重键是 null 不进索引。
// 库版本（IndexedDB 的 version）是 4：升级时只补建缺的对象仓库（2 比 1 多了 playbooks，3 比 2 多了 tags、tripReviews，
// 4 比 3 多了 intents、strategyVersions、accountSnapshots、reconcileRuns），不动已有的记录；
// 格式版本（LEDGER_FORMAT）写在 meta 里：对不上就只读，不迁移、不清库（#236 决定 1）。

const DB_NAME = 'katana.console.ledger'

interface LedgerDB extends DBSchema {
  accounts: { key: string; value: Account; indexes: { rev: number } }
  instruments: { key: string; value: InstrumentSpec; indexes: { rev: number } }
  trades: { key: string; value: Trade; indexes: { rev: number; dedupe: [string, string] } }
  orders: { key: string; value: Order; indexes: { rev: number } }
  cashflows: { key: string; value: Cashflow; indexes: { rev: number } }
  batches: { key: string; value: Batch; indexes: { rev: number } }
  playbooks: { key: string; value: Playbook; indexes: { rev: number } }
  tags: { key: string; value: Tag; indexes: { rev: number } }
  tripReviews: { key: string; value: TripReview; indexes: { rev: number } }
  intents: { key: string; value: Intent; indexes: { rev: number } }
  strategyVersions: { key: string; value: StrategyVersion; indexes: { rev: number } }
  accountSnapshots: { key: string; value: AccountSnapshot; indexes: { rev: number } }
  reconcileRuns: { key: string; value: ReconcileRun; indexes: { rev: number } }
  meta: { key: string; value: { key: string; value: number } }
}

async function readMeta(db: IDBPDatabase, key: string): Promise<number | null> {
  return ((await db.get('meta', key)) as { value: number } | undefined)?.value ?? null
}

/** 用全局的 indexedDB（测试里由 fake-indexeddb/auto 装上）。库的版本比这份代码新时 openDB 抛 VersionError，由调用方当「格式对不上」处理。 */
export async function openIdbPort(): Promise<LedgerPort> {
  const typed = await openDB<LedgerDB>(DB_NAME, 4, {
    upgrade(upgrading) {
      // 按种类循环建仓库，类型系统管不到这种动态名字，这里按无类型的库来写
      const raw = upgrading as unknown as IDBPDatabase
      for (const kind of RECORD_KINDS) {
        if (raw.objectStoreNames.contains(kind)) continue
        const store = raw.createObjectStore(kind, { keyPath: kind === 'instruments' ? 'ref' : 'id' })
        store.createIndex('rev', 'rev')
        if (kind === 'trades') store.createIndex('dedupe', ['accountId', 'dedupeKey'], { unique: true })
      }
      if (!raw.objectStoreNames.contains('meta')) raw.createObjectStore('meta', { keyPath: 'key' })
    },
  })
  const db = typed as unknown as IDBPDatabase

  const port: LedgerPort = {
    async load() {
      const format = await readMeta(db, 'format')
      const rev = (await readMeta(db, 'rev')) ?? 0
      const records = emptyRecords()
      if (format !== LEDGER_FORMAT) return { format, records, rev }
      const cutoff = Date.now() - TOMBSTONE_TTL
      for (const kind of RECORD_KINDS) {
        const all = (await db.getAll(kind)) as { deletedAt: number | null }[]
        const stale: IDBValidKey[] = []
        for (const record of all) {
          if (record.deletedAt === null) (records[kind] as unknown[]).push(record)
          else if (record.deletedAt < cutoff)
            stale.push(
              kind === 'instruments'
                ? (record as unknown as InstrumentSpec).ref
                : (record as unknown as { id: string }).id,
            )
        }
        if (stale.length) {
          // 清过期墓碑：尽力而为，失败不影响读
          const tx = db.transaction(kind, 'readwrite')
          await Promise.all([...stale.map((key) => tx.store.delete(key as string)), tx.done]).catch(() => {})
        }
      }
      return { format, records, rev }
    },
    async dump() {
      const format = await readMeta(db, 'format')
      const rev = (await readMeta(db, 'rev')) ?? 0
      const records = emptyRecords()
      for (const kind of RECORD_KINDS) {
        const all = (await db.getAll(kind)) as { deletedAt?: number | null }[]
        for (const record of all)
          if (record.deletedAt === null || record.deletedAt === undefined) (records[kind] as unknown[]).push(record)
      }
      return { format, records, rev }
    },
    async commit(changes: Changes) {
      const kinds = RECORD_KINDS.filter((kind) => (changes[kind]?.length ?? 0) > 0)
      const tx = db.transaction([...kinds, 'meta'], 'readwrite')
      let rev = ((await tx.objectStore('meta').get('rev')) as { value: number } | undefined)?.value ?? 0
      const firstRev = rev + 1
      const writes: Promise<unknown>[] = []
      for (const kind of kinds) {
        const store = tx.objectStore(kind)
        for (const record of changes[kind] as { rev: number }[]) {
          rev += 1
          record.rev = rev
          writes.push(store.put(record))
        }
      }
      writes.push(tx.objectStore('meta').put({ key: 'rev', value: rev }))
      writes.push(tx.objectStore('meta').put({ key: 'format', value: LEDGER_FORMAT }))
      await Promise.all([...writes, tx.done])
      return { firstRev, lastRev: rev }
    },
    async since(from: number) {
      const changes: Changes = {}
      const range = IDBKeyRange.lowerBound(from, true)
      for (const kind of RECORD_KINDS) {
        const list = await db.getAllFromIndex(kind, 'rev', range)
        if (list.length) (changes as Record<RecordKind, unknown[]>)[kind] = list
      }
      return { changes, rev: (await readMeta(db, 'rev')) ?? 0 }
    },
    async reset() {
      const tx = db.transaction([...RECORD_KINDS, 'meta'], 'readwrite')
      await Promise.all([
        ...RECORD_KINDS.map((kind) => tx.objectStore(kind).clear()),
        tx.objectStore('meta').clear(),
        tx.objectStore('meta').put({ key: 'format', value: LEDGER_FORMAT }),
        tx.objectStore('meta').put({ key: 'rev', value: 0 }),
        tx.done,
      ])
    },
    close: () => db.close(),
  }
  return port
}

// SPDX-License-Identifier: AGPL-3.0-only
import {
  emptyRecords,
  LEDGER_FORMAT,
  RECORD_KINDS,
  type Changes,
  type LedgerRecords,
  type RecordKind,
} from './types.ts'

// 存储接口：台账的数据怎么落盘。正式用 IndexedDB（idb-store.ts）；IndexedDB 用不了（隐私窗口等）或测试里用内存的。
// commit 在一个事务里写一批记录，并在事务里给它们盖递增的 rev（直接写在传进来的记录对象上）；别的标签页按 rev 读增量。

export type PortLoad = {
  /** 库里记的格式版本；空库是 null；对不上 LEDGER_FORMAT 时不读记录（记录是空的），台账进入只读。 */
  format: number | null
  records: LedgerRecords
  rev: number
}

export type LedgerPort = {
  load: () => Promise<PortLoad>
  commit: (changes: Changes) => Promise<{ firstRev: number; lastRev: number }>
  /**
   * 同步落盘（可选）。有它的存储，台账的写入先落盘、成功了才在内存里生效并返回；落盘失败的写入整个被拒，内存不会比库里多。
   * 服务里的网关靠它做到「订单先落盘，再发给场所」（决策记录 0029 第 7 节）。没有它（IndexedDB）走 commit，排队异步落盘。
   */
  commitSync?: (changes: Changes) => { firstRev: number; lastRev: number }
  /**
   * 外层事务回滚的通知（可选，跟 commitSync 配套）：commitSync 落盘后台账立刻并进内存，但它可能在更大的事务里，
   * 外层事务之后回滚时库里没有这些改动；存储在回滚后用库里现在的内容调监听器，台账据此整份重装，内存不留库里没有的状态。
   */
  onRollback?: (listener: (loaded: PortLoad) => void) => void
  /**
   * 整库原样读出，**不看格式版本**：库是旧格式（台账只读）时用来导出。只给活的记录（没有 deletedAt 或为 null）。
   */
  dump: () => Promise<PortLoad>
  /** rev 大于给定值的记录（含墓碑）。 */
  since: (rev: number) => Promise<{ changes: Changes; rev: number }>
  /** 清空整个库，格式记为当前版本（用户确认丢弃旧格式时用）。 */
  reset: () => Promise<void>
  close: () => void
}

/** 墓碑留多久：别的标签页读增量时要能看到删除，过了这个时间启动时清掉。 */
export const TOMBSTONE_TTL = 30 * 24 * 3600_000

export function createMemoryPort(initial?: { format?: number | null }): LedgerPort {
  const stores = new Map<RecordKind, Map<string, { rev: number; deletedAt: number | null }>>()
  for (const kind of RECORD_KINDS) stores.set(kind, new Map())
  let rev = 0
  let format: number | null = initial?.format ?? null
  const keyOf = (kind: RecordKind, record: object) =>
    kind === 'instruments' ? (record as { ref: string }).ref : (record as { id: string }).id
  return {
    load: () => {
      const records = emptyRecords()
      if (format === LEDGER_FORMAT)
        for (const kind of RECORD_KINDS)
          for (const record of stores.get(kind)!.values())
            if (record.deletedAt === null) (records[kind] as unknown[]).push(structuredClone(record))
      return Promise.resolve({ format, records, rev })
    },
    commit: (changes) => {
      format = LEDGER_FORMAT
      const firstRev = rev + 1
      for (const kind of RECORD_KINDS)
        for (const record of (changes[kind] ?? []) as { rev: number; deletedAt: number | null }[]) {
          rev += 1
          record.rev = rev
          stores.get(kind)!.set(keyOf(kind, record), structuredClone(record))
        }
      return Promise.resolve({ firstRev, lastRev: rev })
    },
    dump: () => {
      const records = emptyRecords()
      for (const kind of RECORD_KINDS)
        for (const record of stores.get(kind)!.values())
          if (record.deletedAt === null || record.deletedAt === undefined)
            (records[kind] as unknown[]).push(structuredClone(record))
      return Promise.resolve({ format, records, rev })
    },
    since: (from) => {
      const changes: Changes = {}
      for (const kind of RECORD_KINDS) {
        const list = [...stores.get(kind)!.values()]
          .filter((record) => record.rev > from)
          .map((record) => structuredClone(record))
        if (list.length) (changes as Record<RecordKind, unknown[]>)[kind] = list
      }
      return Promise.resolve({ changes, rev })
    },
    reset: () => {
      for (const store of stores.values()) store.clear()
      rev = 0
      format = LEDGER_FORMAT
      return Promise.resolve()
    },
    close: () => {},
  }
}

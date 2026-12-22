// SPDX-License-Identifier: AGPL-3.0-only
import { openDB, type DBSchema } from 'idb'
import type { FinEntry } from '../fin-brief/book'
import type { BriefEntry, BriefPort, CheckEntry } from './book'

// 稿件存进浏览器的 IndexedDB（规格 #1802 已定第 4 条；用台账同一个库 idb 8，决策记录 0014）。
// 库名 katana.console.briefs，三个对象仓库：entries（稿的各个版本）、checks（明日验证的条件与判定）、financials（AI 财务分析稿，#3009），都按 id 存整条记录。
// 存档格式变了就直接换（AGENTS.md「不保留兼容层」）：读到形状不对的记录跳过，不迁移。

const NAME = 'katana.console.briefs'
/** IndexedDB 的库版本：1 是第一版的两个仓库；2 加了 financials（升级只建新仓库，旧的两个不动）。 */
const VERSION = 2

interface BriefDb extends DBSchema {
  entries: { key: string; value: BriefEntry }
  checks: { key: string; value: CheckEntry }
  financials: { key: string; value: FinEntry }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isEntry = (value: unknown): value is BriefEntry =>
  isRecord(value) && typeof value.id === 'string' && typeof value.module === 'string' && Array.isArray(value.sections)
const isCheck = (value: unknown): value is CheckEntry =>
  isRecord(value) && typeof value.id === 'string' && typeof value.target === 'string' && isRecord(value.check)
const isFin = (value: unknown): value is FinEntry =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  typeof value.key === 'string' &&
  typeof value.symbol === 'string' &&
  isRecord(value.blocks) &&
  isRecord(value.facts) &&
  isRecord(value.coverage)

export function idbBriefPort(): BriefPort {
  const db = openDB<BriefDb>(NAME, VERSION, {
    upgrade(database) {
      if (!database.objectStoreNames.contains('entries')) database.createObjectStore('entries', { keyPath: 'id' })
      if (!database.objectStoreNames.contains('checks')) database.createObjectStore('checks', { keyPath: 'id' })
      if (!database.objectStoreNames.contains('financials')) database.createObjectStore('financials', { keyPath: 'id' })
    },
  })
  return {
    async load() {
      const opened = await db
      const [entries, checks] = await Promise.all([opened.getAll('entries'), opened.getAll('checks')])
      return { entries: entries.filter(isEntry), checks: checks.filter(isCheck) }
    },
    async putEntry(entry) {
      await (await db).put('entries', entry)
    },
    async putCheck(check) {
      await (await db).put('checks', check)
    },
    fin: {
      async load() {
        return (await (await db).getAll('financials')).filter(isFin)
      },
      async put(entry) {
        await (await db).put('financials', entry)
      },
    },
  }
}

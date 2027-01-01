// SPDX-License-Identifier: AGPL-3.0-only
import type { StoragePort } from '../model'
import { isCategoryId, type CategoryId } from './backup-format'
import type { SourceKind } from './import-identify'

// 导入记录（#2925，按批次撤回搬自 #2780；TSP Y08 的「批次可回滚」）：每次确认导入记一个批次，记下这一批写进去的每一条怎么撤：
// 新建的删掉，换掉的换回原样（原样存在批次里），台账的那一批走台账自己的批次撤销（只给记录盖删除时刻，行留着，不物理删；
// 这一批新建的账户归档，不删）。撤回只碰这一批写进去的，之后别处的改动不动。
// TSP 的回滚是按扩展包版本回退（ImportCenter.tsx 的 rollback），没有按导入批次撤；我们精确到批次（读取提交 ef7a9c9，2026-12-07）。
// 存在浏览器的本机存储里，跟工作区存档一样只在这台电脑上（导入的东西本来就在这台电脑上）。

export const IMPORT_BATCHES_KEY = 'katana.console.import-batches.v1'

export type BatchEntry =
  /**
   * scripts：导入脚本库时带来的每份脚本的指纹；imported：导入偏好组时实际写入的非脚本键值。
   * 撤回只收回这一批带来且之后没动过的，导入后新建、改过的留着。
   */
  | {
      category: CategoryId
      op: 'created'
      ref: string
      label: string
      scripts?: string[]
      imported?: Record<string, unknown>
      reverted?: true
    }
  /** 换掉了本机原来那一条：previous 是原来的内容，撤回时换回去；ref 是现在那一条的标识（有的类换完标识会变）。 */
  | {
      category: CategoryId
      op: 'replaced'
      ref: string
      label: string
      previous: unknown
      scripts?: string[]
      imported?: Record<string, unknown>
      reverted?: true
    }
  /** 台账：ref 是台账的批次（import.commit 写的，没有成交时是 null）；account 是这一批新建的账户（追加到已有账户时是 null）。 */
  | { category: 'ledger'; op: 'ledger'; ref: string | null; label: string; account: string | null; reverted?: true }
  /** 密钥：ref 是本机服务那边的批次（旧值存在保险箱里），撤回交给服务；label 写了几个名字。 */
  | { category: 'secrets'; op: 'secrets'; ref: string; label: string; reverted?: true }

export type ImportBatch = {
  id: string
  /** 单调序号（#3477）：排导入先后不靠系统时钟，时钟回拨不颠倒。旧记录可能没有，按排在有号的后面。 */
  seq?: number
  at: number
  file: string
  kind: SourceKind
  entries: BatchEntry[]
  /** 确认了但没写进去的（满了、服务不收……）：只记名字与原因，撤回时不管。 */
  failed: { label: string; message: string }[]
  revertedAt: number | null
  /** 撤回时没撤成的（已经被删了、服务没连上……）。 */
  revertFailed: { label: string; message: string }[]
}

export type RevertStep =
  | { do: 'remove'; index?: number; entry: Extract<BatchEntry, { op: 'created' }> }
  | { do: 'restore'; index?: number; entry: Extract<BatchEntry, { op: 'replaced' }> }
  | { do: 'ledger'; index?: number; entry: Extract<BatchEntry, { op: 'ledger' }> }
  | { do: 'secrets'; index?: number; entry: Extract<BatchEntry, { op: 'secrets' }> }

function compareBatches(a: ImportBatch, b: ImportBatch): number {
  if (a.seq !== undefined && b.seq !== undefined && a.seq !== b.seq) return b.seq - a.seq
  if (a.seq !== undefined && b.seq === undefined) return -1
  if (a.seq === undefined && b.seq !== undefined) return 1
  return b.at - a.at
}

/** 下一批的单调序号：比存着的所有批次都大一，不受系统时钟回拨影响。 */
export function nextBatchSeq(batches: readonly ImportBatch[]): number {
  return batches.reduce((max, item) => (item.seq !== undefined && item.seq > max ? item.seq : max), 0) + 1
}

const pendingKeys = (batch: ImportBatch) =>
  batch.entries
    .filter((entry) => entry.reverted !== true)
    // 密钥的 ref 是各批自己的批次号，看不出同不同名：有一批没撤完就都等着
    .map((entry) => (entry.category === 'secrets' ? 'secrets' : `${entry.category}|${entry.ref ?? ''}`))

/**
 * 现在能撤的批次：按单调序号从最近一次往前，跳过已撤完和空批次（#3477）。
 * 一批撤过、还剩撤不掉的，不挡住更早的；更早那批动的是同一样东西时仍要等，免得后撤的又盖回去。
 */
export function revertibleBatches(batches: readonly ImportBatch[]): ImportBatch[] {
  const out: ImportBatch[] = []
  const stuck = new Set<string>()
  for (const batch of [...batches].sort(compareBatches)) {
    if (batch.revertedAt !== null || batch.entries.length === 0) continue
    const keys = pendingKeys(batch)
    if (!keys.some((key) => stuck.has(key))) out.push(batch)
    if (batch.revertFailed.length === 0) break
    for (const key of keys) stuck.add(key)
  }
  return out
}

/** 撤回的计划：倒着撤（后写的先撤），跳过已经撤成的条目；撤完的批次没有可撤的。 */
export function revertPlan(batch: ImportBatch): RevertStep[] {
  if (batch.revertedAt !== null) return []
  return batch.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.reverted !== true)
    .reverse()
    .map(({ entry, index }): RevertStep => {
      if (entry.op === 'created') return { do: 'remove', index, entry }
      if (entry.op === 'replaced') return { do: 'restore', index, entry }
      if (entry.op === 'secrets') return { do: 'secrets', index, entry }
      return { do: 'ledger', index, entry }
    })
}

/** 一批里每类写了几条：导入记录的一行上写「工作区 2 · 自选 1」用。 */
export function batchCounts(batch: Pick<ImportBatch, 'entries'>): { category: CategoryId; count: number }[] {
  const counts = new Map<CategoryId, number>()
  for (const entry of batch.entries) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1)
  return [...counts].map(([category, count]) => ({ category, count }))
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): value is string => typeof value === 'string'
const KINDS: readonly SourceKind[] = ['backup', 'workspace', 'source', 'ledger', 'category']

function decodeEntry(value: unknown): BatchEntry | null {
  if (!isRecord(value) || !isCategoryId(value.category) || !str(value.label)) return null
  const scripts = Array.isArray(value.scripts) ? { scripts: value.scripts.filter(str) } : {}
  const imported = isRecord(value.imported) ? { imported: value.imported } : {}
  const reverted = value.reverted === true ? { reverted: true as const } : {}
  if (value.op === 'created' && str(value.ref))
    return {
      category: value.category,
      op: 'created',
      ref: value.ref,
      label: value.label,
      ...scripts,
      ...imported,
      ...reverted,
    }
  if (value.op === 'replaced' && str(value.ref) && 'previous' in value)
    return {
      category: value.category,
      op: 'replaced',
      ref: value.ref,
      label: value.label,
      previous: value.previous,
      ...scripts,
      ...imported,
      ...reverted,
    }
  if (value.op === 'ledger' && value.category === 'ledger')
    return {
      category: 'ledger',
      op: 'ledger',
      ref: str(value.ref) ? value.ref : null,
      label: value.label,
      account: str(value.account) ? value.account : null,
      ...reverted,
    }
  if (value.op === 'secrets' && value.category === 'secrets' && str(value.ref))
    return { category: 'secrets', op: 'secrets', ref: value.ref, label: value.label, ...reverted }
  return null
}

const decodeNotes = (value: unknown) =>
  Array.isArray(value)
    ? value.flatMap((item) =>
        isRecord(item) && str(item.label) && str(item.message) ? [{ label: item.label, message: item.message }] : [],
      )
    : []

/** 读导入记录：认不得的批次丢掉（不迁移旧格式），最新的在前。 */
export function decodeBatches(raw: string | null): ImportBatch[] {
  let value: unknown
  try {
    value = JSON.parse(raw ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(value)) return []
  return value
    .flatMap((item): ImportBatch[] => {
      if (!isRecord(item) || !str(item.id) || typeof item.at !== 'number' || !str(item.file)) return []
      if (!KINDS.includes(item.kind as SourceKind) || !Array.isArray(item.entries)) return []
      const seq = typeof item.seq === 'number' && Number.isInteger(item.seq) && item.seq > 0 ? { seq: item.seq } : {}
      return [
        {
          id: item.id,
          ...seq,
          at: item.at,
          file: item.file,
          kind: item.kind as SourceKind,
          entries: item.entries.flatMap((entry) => decodeEntry(entry) ?? []),
          failed: decodeNotes(item.failed),
          revertedAt: typeof item.revertedAt === 'number' ? item.revertedAt : null,
          revertFailed: decodeNotes(item.revertFailed),
        },
      ]
    })
    .sort(compareBatches)
}

/** 浏览器的本机存储（取不到时读回 null、写抛错，调用处按「存不下」处理）。 */
export const browserStorage: StoragePort = {
  getItem: (key) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem: (key, value) => localStorage.setItem(key, value),
}

export function loadBatches(storage: Pick<StoragePort, 'getItem'>): ImportBatch[] {
  try {
    return decodeBatches(storage.getItem(IMPORT_BATCHES_KEY))
  } catch {
    return []
  }
}

/** 存导入记录；存不下（本机存储满了或不可用）回 false，界面写出来。 */
export function saveBatches(storage: StoragePort, batches: readonly ImportBatch[]): boolean {
  try {
    storage.setItem(IMPORT_BATCHES_KEY, JSON.stringify(batches))
    return true
  } catch {
    return false
  }
}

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

/**
 * done：这一条已经撤成；half：两步才撤完的做成了第一步（监控规则删掉了导入的、工作区放回了原稿、台账撤了批次）。
 * 只用于整批没撤完时的重试：做过的不再做。早先的记录没有，就当都没做。
 */
export type BatchEntry = { done?: boolean; half?: boolean } & BatchChange

type BatchChange =
  /** scripts：导入脚本库时带来的每份脚本的指纹。撤回只收回没动过的，导入后新建、改过的不删。 */
  | { category: CategoryId; op: 'created'; ref: string; label: string; scripts?: string[] }
  /** 换掉了本机原来那一条：previous 是原来的内容，撤回时换回去；ref 是现在那一条的标识（有的类换完标识会变）。 */
  | {
      category: CategoryId
      op: 'replaced'
      ref: string
      label: string
      previous: unknown
      scripts?: string[]
    }
  /** 台账：ref 是台账的批次（import.commit 写的，没有成交时是 null）；account 是这一批新建的账户（追加到已有账户时是 null）。 */
  | { category: 'ledger'; op: 'ledger'; ref: string | null; label: string; account: string | null }
  /** 密钥：ref 是本机服务那边的批次（旧值存在保险箱里），撤回交给服务；label 写了几个名字。 */
  | { category: 'secrets'; op: 'secrets'; ref: string; label: string }

export type ImportBatch = {
  id: string
  /** 写入顺序，递增；谁较新只看它，时间只用来显示。 */
  seq: number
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
  | { do: 'remove'; entry: Extract<BatchEntry, { op: 'created' }> }
  | { do: 'restore'; entry: Extract<BatchEntry, { op: 'replaced' }> }
  | { do: 'ledger'; entry: Extract<BatchEntry, { op: 'ledger' }> }
  | { do: 'secrets'; entry: Extract<BatchEntry, { op: 'secrets' }> }

/** 撤回的计划：倒着撤（后写的先撤）；撤过的批次没有可撤的。 */
export function revertPlan(batch: ImportBatch): RevertStep[] {
  if (batch.revertedAt !== null) return []
  const pending = batch.entries.filter((entry) => !entry.done)
  return pending.reverse().map((entry): RevertStep => {
    if (entry.op === 'created') return { do: 'remove', entry }
    if (entry.op === 'replaced') return { do: 'restore', entry }
    if (entry.op === 'secrets') return { do: 'secrets', entry }
    return { do: 'ledger', entry }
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
  const change = decodeChange(value)
  if (!change || !isRecord(value)) return null
  const done = value.done === true ? { done: true } : {}
  return { ...change, ...done, ...(value.half === true ? { half: true } : {}) }
}

function decodeChange(value: unknown): BatchChange | null {
  if (!isRecord(value) || !isCategoryId(value.category) || !str(value.label)) return null
  const scripts = Array.isArray(value.scripts) ? { scripts: value.scripts.filter(str) } : {}
  if (value.op === 'created' && str(value.ref))
    return { category: value.category, op: 'created', ref: value.ref, label: value.label, ...scripts }
  if (value.op === 'replaced' && str(value.ref) && 'previous' in value)
    return {
      category: value.category,
      op: 'replaced',
      ref: value.ref,
      label: value.label,
      previous: value.previous,
      ...scripts,
    }
  if (value.op === 'ledger' && value.category === 'ledger')
    return {
      category: 'ledger',
      op: 'ledger',
      ref: str(value.ref) ? value.ref : null,
      label: value.label,
      account: str(value.account) ? value.account : null,
    }
  if (value.op === 'secrets' && value.category === 'secrets' && str(value.ref))
    return { category: 'secrets', op: 'secrets', ref: value.ref, label: value.label }
  return null
}

const decodeNotes = (value: unknown) =>
  Array.isArray(value)
    ? value.flatMap((item) =>
        isRecord(item) && str(item.label) && str(item.message) ? [{ label: item.label, message: item.message }] : [],
      )
    : []

/** 读导入记录：认不得的批次丢掉（不迁移旧格式），最新的在前。没有序号的旧记录按存着的顺序补。 */
export function decodeBatches(raw: string | null): ImportBatch[] {
  let value: unknown
  try {
    value = JSON.parse(raw ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(value)) return []
  return value
    .flatMap((item, index, all): ImportBatch[] => {
      if (!isRecord(item) || !str(item.id) || typeof item.at !== 'number' || !str(item.file)) return []
      if (!KINDS.includes(item.kind as SourceKind) || !Array.isArray(item.entries)) return []
      return [
        {
          id: item.id,
          seq: typeof item.seq === 'number' ? item.seq : all.length - index,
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
    .sort((a, b) => b.seq - a.seq)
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

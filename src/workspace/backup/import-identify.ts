// SPDX-License-Identifier: AGPL-3.0-only
import { strFromU8 } from 'fflate'
import { BACKUP_KIND } from '@katanaview/ledger'
import { decodeWorkspaceState } from '../model'
import { isCategoryId, looksLikeZip, readBackup, type BackupReadFailure } from './backup-format'
import type { IncomingCategory } from './import-plan'

// 导入中心的入口（#2925，TSP Y08）：一个入口收我们导出过的任何文件，先认出是什么，再交给预览。
// 认法照 TSP 的 import_center.py 的 inspect_uploads（MIT，读取提交 ef7a9c9，2026-12-07）：ZIP 看包里的清单，JSON 看格式标记，其余看扩展名；
// 我们认的是自己导出过的几种：整包备份 ZIP、工作区管理导出的工作区 JSON、数据源编辑器导出的 .yaml、台账的整库 JSON、备份包里单拿出来的一类 JSON。
// 认不出的不猜，说清为什么。只读，不写任何东西。

export type SourceKind = 'backup' | 'workspace' | 'source' | 'ledger' | 'category'
export type IdentifyFailure = 'empty' | 'unknown' | 'notJson' | BackupReadFailure
export type Identified =
  | { ok: true; kind: SourceKind; createdAt: string | null; appVersion: string | null; categories: IncomingCategory[] }
  | { ok: false; reason: IdentifyFailure; version?: number }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const one = (kind: SourceKind, id: IncomingCategory['id'], items: unknown[]): Identified => ({
  ok: true,
  kind,
  createdAt: null,
  appVersion: null,
  categories: [{ id, status: 'ok', items, count: items.length }],
})

export async function identifyFile(name: string, bytes: Uint8Array): Promise<Identified> {
  if (bytes.length === 0) return { ok: false, reason: 'empty' }
  if (looksLikeZip(bytes)) {
    const read = await readBackup(bytes)
    if (!read.ok)
      return { ok: false, reason: read.reason, ...(read.version === undefined ? {} : { version: read.version }) }
    return {
      ok: true,
      kind: 'backup',
      createdAt: read.manifest.createdAt,
      appVersion: read.manifest.appVersion || null,
      categories: read.categories,
    }
  }
  let text: string
  try {
    text = strFromU8(bytes)
  } catch {
    return { ok: false, reason: 'unknown' }
  }
  if (/\.ya?ml$/i.test(name)) return one('source', 'sources', [{ text }])
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, reason: /\.json$/i.test(name) ? 'notJson' : 'unknown' }
  }
  if (isRecord(value) && value.kind === BACKUP_KIND) return one('ledger', 'ledger', [value])
  if (isRecord(value) && isCategoryId(value.category) && Array.isArray(value.items))
    return one('category', value.category, value.items as unknown[])
  const workspaces = decodeWorkspaceState(text)
  // 工作区管理导出的文件是一份只有一个工作区的存档；读原文里的工作区（解码会补默认、去掉坏的），条目各自再校验一遍。
  if (workspaces && isRecord(value) && Array.isArray(value.workspaces))
    return one('workspace', 'workspaces', value.workspaces as unknown[])
  return { ok: false, reason: 'unknown' }
}

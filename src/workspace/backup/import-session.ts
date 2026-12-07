// SPDX-License-Identifier: AGPL-3.0-only
import type { ConsoleController } from '../store'
import type { StoragePort } from '../model'
import { incomingRows } from './backup-entries'
import { buildBackup, CATEGORY_IDS, type CategoryId } from './backup-format'
import { applyStep, collectCategory, existingEntries, revertStep, type BackupServices } from './backup-sources'
import { identifyFile, type IdentifyFailure, type SourceKind } from './import-identify'
import { loadBatches, revertPlan, saveBatches, type ImportBatch } from './import-batches'
import { planSteps, previewCategory, type CategoryPreview, type Choice } from './import-plan'

// 备份与导入中心的三件事串起来（#2777）：生成备份包、读文件出预览（只读）、确认后写入并记批次、按批次撤回。
// 界面（设置 › 备份与导入）只调这里；每一步的规则在各自的纯函数里（backup-format、backup-entries、import-plan、import-batches）。

export type Context = { controller: ConsoleController; services: BackupServices; storage: StoragePort }

/** 生成备份：按勾的类别读本机现状、打包。读不到的类别不进包（界面上本来就勾不了）。 */
export async function createBackup(
  context: Context,
  selected: readonly CategoryId[],
  now: number,
): Promise<{ zip: Uint8Array; counts: { id: CategoryId; count: number }[]; missing: CategoryId[] }> {
  const categories: { id: CategoryId; items: unknown[] }[] = []
  const missing: CategoryId[] = []
  for (const id of CATEGORY_IDS) {
    if (!selected.includes(id)) continue
    const collected = await collectCategory(context, id)
    if (collected.ok) categories.push({ id, items: collected.items })
    else missing.push(id)
  }
  const { manifest, zip } = await buildBackup({ createdAt: now, categories })
  return { zip, counts: manifest.categories.map(({ id, count }) => ({ id, count })), missing }
}

export type ImportPreview = {
  file: string
  kind: SourceKind
  createdAt: string | null
  categories: CategoryPreview[]
}

/** 读文件出预览：认文件、逐类跟本机比同名。不写任何东西。 */
export async function previewImport(
  context: Context,
  file: string,
  bytes: Uint8Array,
): Promise<{ ok: true; preview: ImportPreview } | { ok: false; reason: IdentifyFailure; version?: number }> {
  const identified = await identifyFile(file, bytes)
  if (!identified.ok) return identified
  const categories: CategoryPreview[] = []
  for (const incoming of identified.categories) {
    const existing = incoming.status === 'ok' ? await existingEntries(context, incoming.id) : []
    categories.push(previewCategory(incoming, existing, incomingRows))
  }
  categories.sort((a, b) => CATEGORY_IDS.indexOf(a.id) - CATEGORY_IDS.indexOf(b.id))
  return { ok: true, preview: { file, kind: identified.kind, createdAt: identified.createdAt, categories } }
}

/** 确认导入：照预览与选择一步一步写，写成的记进一个批次存起来。一条都没写成也记（失败的原因在批次里）。 */
export async function commitImport(
  context: Context,
  preview: ImportPreview,
  choices: Readonly<Record<string, Choice>>,
  now: number,
): Promise<{ batch: ImportBatch; saved: boolean }> {
  const batch: ImportBatch = {
    id: `imp-${crypto.randomUUID().slice(0, 8)}`,
    at: now,
    file: preview.file,
    kind: preview.kind,
    entries: [],
    failed: [],
    revertedAt: null,
    revertFailed: [],
  }
  for (const step of planSteps(preview.categories, choices)) {
    const result = await applyStep(context, step, preview.file)
    if (result.ok) batch.entries.push(result.entry)
    else batch.failed.push({ label: step.row.label, message: result.message })
  }
  const saved = saveBatches(context.storage, [batch, ...loadBatches(context.storage)])
  return { batch, saved }
}

/** 整批撤回：倒着撤这一批写进去的；撤不成的记下原因，批次照样标成撤过（不重复撤）。 */
export async function revertBatch(
  context: Context,
  batchId: string,
  now: number = Date.now(),
): Promise<ImportBatch | null> {
  const batches = loadBatches(context.storage)
  const batch = batches.find((item) => item.id === batchId)
  if (!batch || batch.revertedAt !== null) return null
  const revertFailed: ImportBatch['revertFailed'] = []
  for (const step of revertPlan(batch)) {
    const result = await revertStep(context, step)
    if (!result.ok) revertFailed.push({ label: step.entry.label, message: result.message })
  }
  const next: ImportBatch = { ...batch, revertedAt: now, revertFailed }
  saveBatches(
    context.storage,
    batches.map((item) => (item.id === batchId ? next : item)),
  )
  return next
}

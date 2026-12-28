// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ConsoleController } from '../store'
import type { StoragePort } from '../model'
import { incomingRows, type ExistingEntry } from './backup-entries'
import { buildBackup, CATEGORY_IDS, type CategoryId, type Envelope } from './backup-format'
import {
  applyStep,
  currentFingerprint,
  collectCategory,
  existingEntries,
  revertStep,
  type BackupServices,
} from './backup-sources'
import { identifyFile, type IdentifyFailure, type SourceKind } from './import-identify'
import { loadBatches, revertPlan, saveBatches, type ImportBatch, type RevertStep } from './import-batches'
import {
  planSteps,
  previewCategory,
  type CategoryPreview,
  type Choice,
  type IncomingCategory,
  type PreviewRow,
} from './import-plan'

// 导入与备份的几件事串起来（#2925）：生成备份包、读文件出预览（只读）、确认后写入并记批次、按批次撤回。
// 界面（设置 › 导入与备份）只调这里；每一步的规则在各自的纯函数里（backup-format、backup-entries、import-plan、import-batches）。

export type Context = { controller: ConsoleController; services: BackupServices; storage: StoragePort }

/** 生成备份：按勾的类别读本机现状、打包。读不到的类别不进包，记在 missing 里（带服务回的错误码）。 */
export async function createBackup(
  context: Context,
  selected: readonly CategoryId[],
  now: number,
  options: { appVersion: string; passphrase?: string },
): Promise<{
  zip: Uint8Array
  counts: { id: CategoryId; count: number }[]
  missing: { id: CategoryId; error?: string }[]
  skippedPages: string[]
}> {
  const categories: { id: CategoryId; items: unknown[]; count?: number; envelope?: Envelope }[] = []
  const missing: { id: CategoryId; error?: string }[] = []
  const skippedPages: string[] = []
  for (const id of CATEGORY_IDS) {
    if (!selected.includes(id)) continue
    const collected = await collectCategory(context, id, { passphrase: options.passphrase })
    if (collected.ok) skippedPages.push(...(collected.skippedPages ?? []))
    if (collected.ok)
      categories.push({
        id,
        items: collected.items,
        ...(collected.count === undefined ? {} : { count: collected.count }),
        ...(collected.envelope ? { envelope: collected.envelope } : {}),
      })
    else missing.push({ id, ...(collected.error ? { error: collected.error } : {}) })
  }
  const { manifest, zip } = await buildBackup({ createdAt: now, appVersion: options.appVersion, categories })
  return { zip, counts: manifest.categories.map(({ id, count }) => ({ id, count })), missing, skippedPages }
}

export type ImportPreview = {
  file: string
  kind: SourceKind
  createdAt: string | null
  appVersion: string | null
  categories: CategoryPreview[]
  /** 包里密钥那一类的信封（不透明的文本，只交给本机服务）；没有是 null。 */
  secrets: string | null
}

/** 密钥一类的预览：要口令，由本机服务解开，只回名字与状态。 */
async function previewSecrets(
  context: Context,
  incoming: IncomingCategory,
  passphrase: string | null,
): Promise<{ preview: CategoryPreview; file: string | null }> {
  const id = incoming.id
  const empty = { added: 0, conflicts: 0, skipped: incoming.count }
  if (incoming.status !== 'ok') return { preview: previewCategory(incoming, [], incomingRows), file: null }
  const file = JSON.stringify(incoming.items[0])
  const inspected = await context.services.secrets.inspect(file, passphrase)
  if (!inspected.ok) {
    const kind = inspected.error === 'bad_passphrase' ? 'badPassphrase' : 'unavailable'
    return { preview: { id, problem: { kind }, rows: [], counts: empty }, file }
  }
  if ('locked' in inspected.value)
    return { preview: { id, problem: { kind: 'locked' }, rows: [], counts: empty }, file }
  const rows = inspected.value.items.map(({ name, state }, index): PreviewRow => {
    const existing: ExistingEntry = { key: name, label: name, detail: '', fingerprint: null, ref: name, single: true }
    const base = { id: `${id}:${index}`, category: id, label: name, detail: '', key: name, payload: name }
    if (state === 'new') return { ...base, state: { status: 'new' } }
    return { ...base, state: { status: state === 'same' ? 'same' : 'conflict', existing } }
  })
  const counts = {
    added: rows.filter((row) => row.state.status === 'new').length,
    conflicts: rows.filter((row) => row.state.status === 'conflict').length,
    skipped: rows.filter((row) => row.state.status === 'same').length,
  }
  return { preview: { id, problem: null, rows, counts }, file }
}

/** 扩展只有清单：没装的、版本不同的标「要装」（跳过），装着同一版的算相同。 */
function extensionsInstall(preview: CategoryPreview): CategoryPreview {
  const rows = preview.rows.map((row): PreviewRow =>
    row.state.status === 'new' || row.state.status === 'conflict'
      ? { ...row, state: { status: 'skip', reason: 'install' } }
      : row,
  )
  return { ...preview, rows, counts: { added: 0, conflicts: 0, skipped: rows.length } }
}

/** 读文件出预览：认文件、逐类跟本机比同名。不写任何东西。passphrase 只用来让本机服务解开密钥那一类。 */
export async function previewImport(
  context: Context,
  file: string,
  bytes: Uint8Array,
  passphrase: string | null = null,
): Promise<{ ok: true; preview: ImportPreview } | { ok: false; reason: IdentifyFailure; version?: number }> {
  const identified = await identifyFile(file, bytes)
  if (!identified.ok) return identified
  const categories: CategoryPreview[] = []
  let secrets: string | null = null
  for (const incoming of identified.categories) {
    if (incoming.id === 'secrets') {
      const shown = await previewSecrets(context, incoming, passphrase)
      categories.push(shown.preview)
      secrets = shown.file
      continue
    }
    const existing = incoming.status === 'ok' ? await existingEntries(context, incoming.id) : []
    const preview = previewCategory(incoming, existing, incomingRows)
    categories.push(incoming.id === 'extensions' && !preview.problem ? extensionsInstall(preview) : preview)
  }
  categories.sort((a, b) => CATEGORY_IDS.indexOf(a.id) - CATEGORY_IDS.indexOf(b.id))
  return {
    ok: true,
    preview: {
      file,
      kind: identified.kind,
      createdAt: identified.createdAt,
      appVersion: identified.appVersion,
      categories,
      secrets,
    },
  }
}

/**
 * 确认导入：照预览与选择一步一步写，写成的记进一个批次存起来。一条都没写成也记（失败的原因在批次里）。
 * excluded 是人取消勾选的类；密钥那一类整批交给本机服务写（它先把旧值存进保险箱，撤回按服务的批次）。
 */
export async function commitImport(
  context: Context,
  preview: ImportPreview,
  choices: Readonly<Record<string, Choice>>,
  now: number,
  options: { excluded?: ReadonlySet<CategoryId>; passphrase?: string | null } = {},
): Promise<{ batch: ImportBatch; saved: boolean }> {
  const batch: ImportBatch = {
    id: `imp-${crypto.randomUUID().slice(0, 8)}`,
    seq: Math.max(0, ...loadBatches(context.storage).map((item) => item.seq)) + 1,
    at: now,
    file: preview.file,
    kind: preview.kind,
    entries: [],
    failed: [],
    revertedAt: null,
    revertFailed: [],
  }
  const steps = planSteps(preview.categories, choices, options.excluded)
  // 密钥在前：数据源连上游时要用它的 token。
  const secretSteps = steps.filter((step) => step.row.category === 'secrets')
  if (secretSteps.length > 0) {
    const names = secretSteps.map((step) => step.row.payload as string)
    const applied =
      preview.secrets && options.passphrase
        ? await context.services.secrets.apply(preview.secrets, options.passphrase, names)
        : ({ ok: false, error: 'passphrase_required' } as const)
    if (applied.ok) {
      if (applied.value.written.length > 0)
        batch.entries.push({
          category: 'secrets',
          op: 'secrets',
          ref: applied.value.batch,
          label: applied.value.written.map((item) => item.name).join(', '),
        })
      for (const name of applied.value.failed) batch.failed.push({ label: name, message: 'vault_unavailable' })
    } else for (const name of names) batch.failed.push({ label: name, message: applied.error })
  }
  for (const step of steps) {
    if (step.row.category === 'secrets') continue
    const { category } = step.row
    const before =
      category === 'prefs' ? (step.row.payload as { group: string }).group : step.op === 'replace' ? step.ref : null
    const was = before === null ? null : ((await currentFingerprint(context, category, before))?.here ?? null)
    const result = await applyStep(context, step, preview.file)
    const wrote =
      result.ok && result.entry.ref !== null
        ? (await currentFingerprint(context, category, result.entry.ref))?.here
        : null
    if (result.ok) batch.entries.push(wrote ? { ...result.entry, was, wrote } : result.entry)
    else batch.failed.push({ label: step.row.label, message: result.message })
  }
  const saved = saveBatches(context.storage, [batch, ...loadBatches(context.storage)])
  return { batch, saved }
}

/** 能撤的只有最近一次还没撤的导入（记录是新的在前）：撤回整组换回原稿，只能像撤销那样从后往前。 */
export function revertableBatch(batches: readonly ImportBatch[]): string | null {
  return batches.find((batch) => batch.revertedAt === null && batch.entries.length > 0)?.id ?? null
}

/** 撤一条之前先看现状：已经是原稿就算撤好了；既不是原稿也不是这批写进去的，是之后改过的，不盖。 */
async function revertEntry(context: Context, step: RevertStep) {
  const { entry } = step
  const now = entry.wrote === undefined ? null : await currentFingerprint(context, entry.category, entry.ref!)
  if (now) {
    const was = entry.was ?? null
    const original = now.here === was || (now.here === null && was !== null && now.all.includes(was))
    // 脚本不在指纹里：带了脚本的那组照样走一遍，逐份的比对在撤回里。
    if (original && !(entry.category === 'prefs' && 'scripts' in entry && entry.scripts?.length))
      return { ok: true as const }
    // 换回时要先删后加的两类：上一回删掉了、没加回去的，现在是空的，接着做完。
    const halfway =
      now.here === null && entry.op === 'replaced' && ['monitorRules', 'workspaces'].includes(entry.category)
    if (!original && !halfway && now.here !== entry.wrote) return { ok: true as const, note: t`导入之后改过了，没动` }
  }
  return revertStep(context, step)
}

/**
 * 撤回最近一次导入：倒着撤这一批写进去的。有一条撤不成，这批就仍算没撤（继续挡着更早的），可以再点。
 * 「已撤」的记录存不下也算没撤成。
 */
export async function revertBatch(
  context: Context,
  batchId: string,
  now: number = Date.now(),
): Promise<ImportBatch | null> {
  const batches = loadBatches(context.storage)
  const batch = batches.find((item) => item.id === batchId)
  if (!batch || batch.id !== revertableBatch(batches)) return null
  const revertFailed: ImportBatch['revertFailed'] = []
  let failed = false
  for (const step of revertPlan(batch)) {
    const result = await revertEntry(context, step)
    const message = result.ok ? result.note : result.message
    failed ||= !result.ok
    if (message !== undefined) revertFailed.push({ label: step.entry.label, message })
  }
  const next: ImportBatch = { ...batch, revertedAt: failed ? null : now, revertFailed }
  const saved = saveBatches(
    context.storage,
    batches.map((item) => (item.id === batchId ? next : item)),
  )
  if (saved) return next
  const unsaved = { label: batch.file, message: t`撤回记录没存下（本机存储满了），腾出空间后再撤一次` }
  return { ...next, revertedAt: null, revertFailed: [...revertFailed, unsaved] }
}

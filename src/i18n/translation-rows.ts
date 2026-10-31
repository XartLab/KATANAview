// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'
import { t } from '@lingui/core/macro'
import { compileText, hasText } from './compile'
import { isHashId, placeholderNames, renderMessage } from './inspect'
import { mergeLayers, type LayerName } from './layers'
import { messageId } from './message-id'
import { MAX_OVERRIDE_LENGTH } from './overrides'
import { EXPLICIT_ID_COMMENT, parsePo, serializePo, type PoEntry } from './po-file'

// 翻译页的数据（#1513，规格 #1460 实现决定 6）：把四层目录摊成「一个 id 一行」的表，以及导入预览、导出、复制语言。
// 全是纯函数；谁来读目录、往哪存在 catalogs.ts 与外壳那一侧。条目的分层与回退规则见 layers.ts。

export interface TranslationRow {
  readonly id: string
  /** zh-CN 源文（占位符写成 {名字}）；源文里没有这条（扩展包自己的、已不用的）是 null。 */
  readonly source: string | null
  /** 这种语言的内置译文，没有或留空是 null。 */
  readonly builtin: string | null
  /** 用户层的译文（偏好里改的，或整套用户语言里的），没有是 null。 */
  readonly user: string | null
  /** 合并后现在显示的译文。 */
  readonly current: string
  readonly origin: LayerName
  /** origin 是扩展包时，包名。 */
  readonly pack: string | null
  /** 源文里的占位符名字；没有源文是 null（不查占位符）。 */
  readonly placeholders: readonly string[] | null
  /** 用户层这一条有什么问题（写法不支持、占位符对不上、id 已不存在）；没问题是 null。 */
  readonly problem: string | null
}

export interface RowLayers {
  readonly source: Messages
  readonly builtin: Messages
  readonly user: Readonly<Record<string, string>>
  readonly pack: Readonly<Record<string, string>>
}

/** 译文和源文的占位符对不对：写法能编、占位符名字集合一样。返回给人看的原因，没问题是 null。placeholders 是 null（没有源文）时只查写法。 */
export function checkTranslation(placeholders: readonly string[] | null, text: string): string | null {
  let names: string[]
  try {
    names = placeholderNames(compileText(text))
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  if (!placeholders) return null
  const missing = placeholders.filter((name) => !names.includes(name))
  const extra = names.filter((name) => !placeholders.includes(name))
  if (missing.length === 0 && extra.length === 0) return null
  const list = (items: string[]) => items.map((name) => `{${name}}`).join(' ')
  const parts: string[] = []
  if (missing.length > 0) parts.push(t`缺少 ${list(missing)}`)
  if (extra.length > 0) parts.push(t`多出 ${list(extra)}`)
  return t`占位符和源文对不上：${parts.join('，')}`
}

const packNameOf = (id: string): string | null => /^pack\.([a-z][a-z0-9-]*)\./.exec(id)?.[1] ?? null

/** 摊成表。顺序：源文里的 id（目录原有次序），再是别处才有的（内置、扩展包、用户层）。 */
export function buildRows(layers: RowLayers): TranslationRow[] {
  const { catalog, problems } = mergeLayers({ ...layers })
  const broken = new Map(problems.filter((item) => item.layer === 'user').map((item) => [item.id, item.reason]))
  const ids = new Set<string>([
    ...Object.keys(layers.source),
    ...Object.keys(layers.builtin),
    ...Object.keys(layers.pack),
    ...Object.keys(layers.user),
  ])
  const rows: TranslationRow[] = []
  for (const id of ids) {
    const sourceMessage = Object.hasOwn(layers.source, id) ? layers.source[id] : undefined
    const builtinMessage = Object.hasOwn(layers.builtin, id) ? layers.builtin[id] : undefined
    const merged = Object.hasOwn(catalog.messages, id) ? catalog.messages[id] : undefined
    const origin = catalog.origins[id]
    const user = Object.hasOwn(layers.user, id) && layers.user[id] !== '' ? layers.user[id] : null
    const placeholders = hasText(sourceMessage) ? placeholderNames(sourceMessage) : null
    let problem: string | null = null
    if (user !== null) {
      problem = broken.get(id) ?? checkTranslation(placeholders, user)
      if (!problem && !hasText(sourceMessage) && !hasText(builtinMessage) && !Object.hasOwn(layers.pack, id))
        problem = t`界面里已经没有这条文案`
    }
    rows.push({
      id,
      source: hasText(sourceMessage) ? renderMessage(sourceMessage) : null,
      builtin: hasText(builtinMessage) ? renderMessage(builtinMessage) : null,
      user,
      current: hasText(merged) ? renderMessage(merged) : '',
      origin: origin ?? 'source',
      pack: origin === 'pack' ? packNameOf(id) : null,
      placeholders,
      problem,
    })
  }
  return rows
}

export type RowFilter = 'all' | 'untranslated' | 'mine' | 'problems'

/** 过滤加搜索。搜 id、源文、译文，不分大小写；「未译」是落到源文的（源语言本身没有未译）。 */
export function filterRows(
  rows: readonly TranslationRow[],
  filter: RowFilter,
  query: string,
  locale: string,
  sourceLocale: string,
): TranslationRow[] {
  const needle = query.trim().toLowerCase()
  return rows.filter((row) => {
    if (filter === 'untranslated' && !(row.origin === 'source' && locale !== sourceLocale)) return false
    if (filter === 'mine' && row.user === null) return false
    if (filter === 'problems' && row.problem === null) return false
    if (needle === '') return true
    return (
      row.id.toLowerCase().includes(needle) ||
      (row.source?.toLowerCase().includes(needle) ?? false) ||
      row.current.toLowerCase().includes(needle)
    )
  })
}

export interface ImportEntry {
  readonly id: string
  readonly text: string
}

export interface ImportPlan {
  readonly add: ImportEntry[]
  readonly overwrite: ImportEntry[]
  readonly problems: { id: string; reason: string }[]
  /** 和现在一样的（不用写）。 */
  readonly unchanged: number
  /** 空译文、待核对（fuzzy）的，不导入。 */
  readonly ignored: number
}

/** .po 里的一条换成最终的 id：`#. id:` 注释 > 显式 id 标记 > msgid 本身就是已有的 id > 源文加上下文算哈希（message-id.ts）。 */
export async function poEntryId(entry: PoEntry, known: ReadonlySet<string>): Promise<string> {
  for (const comment of entry.comments) if (comment.startsWith('id:')) return comment.slice(3).trim()
  if (entry.comments.includes(EXPLICIT_ID_COMMENT)) return entry.msgid
  if (entry.msgctxt === null && known.has(entry.msgid)) return entry.msgid
  return messageId(entry.msgid, entry.msgctxt ?? '')
}

/** 读一份 .po，算出要导入的条目和不导入的原因。 */
export async function readPo(
  text: string,
  known: ReadonlySet<string>,
): Promise<{
  entries: ImportEntry[]
  ignored: number
  problems: { id: string; reason: string }[]
  language: string | null
}> {
  const entries = new Map<string, ImportEntry>()
  const problems: { id: string; reason: string }[] = []
  let ignored = 0
  const file = parsePo(text)
  for (const item of file.entries) {
    if (item.plural) {
      problems.push({ id: item.msgid, reason: t`不支持 gettext 的复数形式，复数写在 ICU 里` })
      continue
    }
    if (item.msgstr === '' || item.fuzzy) {
      ignored += 1
      continue
    }
    const id = await poEntryId(item, known)
    entries.set(id, { id, text: item.msgstr })
  }
  return { entries: [...entries.values()], ignored, problems, language: file.header.Language?.trim() || null }
}

/** .po 文件头的 Language 和要导入的语言不是同一种（fr_FR 和 fr-FR 算同一种，大小写不计）；文件头没写不算不一致。 */
export function languageMismatch(header: string | null, locale: string): boolean {
  if (header === null) return false
  const norm = (tag: string) => tag.replace(/_/g, '-').toLowerCase()
  return norm(header) !== norm(locale)
}

/** 导入预览：对着现在的表，分成新增、覆盖、有问题（跳过）、没变化。 */
export function planImport(
  rows: readonly TranslationRow[],
  incoming: readonly ImportEntry[],
  extra: { ignored?: number; problems?: { id: string; reason: string }[] } = {},
): ImportPlan {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const add: ImportEntry[] = []
  const overwrite: ImportEntry[] = []
  const problems = [...(extra.problems ?? [])]
  let unchanged = 0
  for (const entry of incoming) {
    const row = byId.get(entry.id)
    if (!row) {
      problems.push({ id: entry.id, reason: t`界面里没有这条文案` })
      continue
    }
    if (entry.text.length > MAX_OVERRIDE_LENGTH) {
      problems.push({ id: entry.id, reason: t`译文太长（最多 ${MAX_OVERRIDE_LENGTH} 个字）` })
      continue
    }
    const reason = checkTranslation(row.placeholders, entry.text)
    if (reason) {
      problems.push({ id: entry.id, reason })
      continue
    }
    if (row.user === entry.text || (row.user === null && row.origin !== 'source' && row.current === entry.text)) {
      unchanged += 1
    } else if (row.user === null) add.push(entry)
    else overwrite.push(entry)
  }
  return { add, overwrite, problems, unchanged, ignored: extra.ignored ?? 0 }
}

export interface ExportOptions {
  readonly locale: string
  readonly mode: 'all' | 'mine'
  readonly sourceLocale: string
  /** 带上下文的哈希 id → 上下文（构建时从源语言目录抽出，virtual:message-classes）。 */
  readonly contexts: Readonly<Record<string, string>>
  readonly now: Date
}

/**
 * 导出 .po：msgid 是源文（显式 id 的是 id 本身，带 Lingui 的标记），每条另有一行 `#. id: <id>` 记下最终 id，导回来时不必重算哈希。
 * 「全部」是合并后的完整目录，落到源文的条目 msgstr 留空（Poedit 里显示未译）；「只导改过的」只有用户层的条目。文件头写语言和导出时间。
 */
export function exportPo(rows: readonly TranslationRow[], options: ExportOptions): string {
  const entries: PoEntry[] = []
  for (const row of rows) {
    if (options.mode === 'mine' && row.user === null) continue
    const explicit = !isHashId(row.id) || row.source === null
    const translated = row.origin !== 'source' || options.locale === options.sourceLocale
    const msgstr = row.user ?? (translated ? row.current : '')
    if (options.mode === 'mine' && msgstr === '') continue
    entries.push({
      msgid: explicit ? row.id : (row.source ?? row.id),
      msgctxt: explicit ? null : (options.contexts[row.id] ?? null),
      msgstr,
      comments: explicit ? [EXPLICIT_ID_COMMENT] : [`id: ${row.id}`],
      fuzzy: false,
      plural: false,
    })
  }
  return serializePo({
    header: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Transfer-Encoding': '8bit',
      Language: options.locale,
      'PO-Revision-Date': options.now.toISOString(),
      'X-Generator': 'KatanaConsole',
    },
    entries,
  })
}

/** 新建语言时从别的语言复制：取那种语言现在显示的译文（落到源文的不复制）。写法不支持的（复数）跳过，返回条数。 */
export function copyEntries(rows: readonly TranslationRow[]): { entries: Record<string, string>; skipped: number } {
  const entries: Record<string, string> = {}
  let skipped = 0
  for (const row of rows) {
    if (row.origin === 'source' || row.current === '') continue
    if (checkTranslation(row.placeholders, row.current) !== null) {
      skipped += 1
      continue
    }
    entries[row.id] = row.current
  }
  return { entries, skipped }
}

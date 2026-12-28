// SPDX-License-Identifier: AGPL-3.0-only
import type { ExistingEntry, IncomingRow, SkipReason } from './backup-entries'
import type { CategoryId, CategoryRead } from './backup-format'

// 导入的预览与写入计划（#2925，TSP Y08）：纯函数，不碰存储。预览算出每类「新增 / 同名冲突 / 跳过」，
// 冲突一条一条由人选「保留现有 / 换成导入的 / 两个都留」，再由 planSteps 换成要做的写入。
// 口径照 TSP 的导入中心（tick-stock-panel backend/app/services/import_center.py：先识别、再预览、确认后写入；MIT，读取提交 ef7a9c9，2026-12-07），
// TSP 的冲突是整类一个开关（allow_overwrite，config_backup.py 的 apply_archive），我们逐条定；预览只读，不写任何东西。

export type Choice = 'keep' | 'replace' | 'both'

export type RowState =
  | { status: 'new' }
  | { status: 'conflict'; existing: ExistingEntry }
  /** 同名而且内容一样：不用导。 */
  | { status: 'same'; existing: ExistingEntry }
  /** 文件里前面已经有一条同名的：只导第一条。 */
  | { status: 'duplicate' }
  | { status: 'skip'; reason: SkipReason }

export type PreviewRow = {
  /** 类别:序号，选择按它记。 */
  id: string
  category: CategoryId
  label: string
  detail: string
  key: string | null
  state: RowState
  payload: unknown
}

/** 一类整体的毛病：包里这一类坏了（哈希、缺文件、内容不对），或本机这一类读不到（本机服务没连上、没有这项）。 */
export type CategoryProblem =
  | { kind: 'hashMismatch'; expected: string; actual: string }
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'unavailable' }
  /** 密钥：要口令才解得开。 */
  | { kind: 'locked' }
  | { kind: 'badPassphrase' }

export type CategoryPreview = {
  id: CategoryId
  problem: CategoryProblem | null
  rows: PreviewRow[]
  /** 新增、同名冲突、跳过（内容一样、文件里重复、读不出、需重填，以及整类坏了或读不到的条数）。 */
  counts: { added: number; conflicts: number; skipped: number }
}

/** 一类导入的东西：读包得到的（CategoryRead），或者单个文件认出来的（status 总是 ok）。 */
export type IncomingCategory = CategoryRead

function countsOf(rows: readonly PreviewRow[], damaged: number) {
  let added = 0
  let conflicts = 0
  let skipped = damaged
  for (const row of rows) {
    if (row.state.status === 'new') added += 1
    else if (row.state.status === 'conflict') conflicts += 1
    else skipped += 1
  }
  return { added, conflicts, skipped }
}

/**
 * 算一类的预览。existing 是本机这一类现在有的（null：读不到，整类不能导）。
 * rowsOf 把包里的条目换成一行一条（backup-entries.ts 的 incomingRows），传进来是为了测试时能换掉。
 */
export function previewCategory(
  incoming: IncomingCategory,
  existing: readonly ExistingEntry[] | null,
  rowsOf: (category: CategoryId, items: readonly unknown[]) => IncomingRow[],
): CategoryPreview {
  const { id } = incoming
  if (incoming.status !== 'ok') {
    const problem: CategoryProblem =
      incoming.status === 'hashMismatch'
        ? { kind: 'hashMismatch', expected: incoming.expected, actual: incoming.actual }
        : { kind: incoming.status }
    return { id, problem, rows: [], counts: { added: 0, conflicts: 0, skipped: incoming.count } }
  }
  const incomingRows = rowsOf(id, incoming.items)
  const seen = new Set<string>()
  const rows = incomingRows.map((row, index): PreviewRow => {
    const base = { id: `${id}:${index}`, category: id, label: row.label, detail: row.detail }
    if (row.kind === 'skip') return { ...base, key: null, state: { status: 'skip', reason: row.reason }, payload: null }
    const { key, payload } = row
    if (seen.has(key)) return { ...base, key, state: { status: 'duplicate' }, payload }
    seen.add(key)
    const match = existing?.find((entry) => entry.key === key)
    if (!match) return { ...base, key, state: { status: 'new' }, payload }
    const same = match.fingerprint !== null && match.fingerprint === row.fingerprint
    return { ...base, key, state: { status: same ? 'same' : 'conflict', existing: match }, payload }
  })
  if (existing === null)
    return { id, problem: { kind: 'unavailable' }, rows, counts: { added: 0, conflicts: 0, skipped: rows.length } }
  return { id, problem: null, rows, counts: countsOf(rows, 0) }
}

/**
 * 「本次变更」：按现在的选择，会新增几条、覆盖几条、跳过几条（没勾的类整类算跳过）。确认前顶上那一句与确认按钮用它，
 * 跟 planSteps 同一个口径：新增 = 新建（含「两个都留」），覆盖 = 换成导入的，其余都是跳过。
 */
export function changeSummary(
  categories: readonly CategoryPreview[],
  choices: Readonly<Record<string, Choice>>,
  excluded: ReadonlySet<CategoryId> = new Set(),
) {
  const steps = planSteps(categories, choices, excluded)
  const added = steps.filter((step) => step.op === 'create').length
  const replaced = steps.length - added
  const total = categories.reduce((sum, category) => sum + Math.max(category.rows.length, category.counts.skipped), 0)
  return { added, replaced, skipped: Math.max(0, total - steps.length) }
}

/** 整个预览的合计：确认按钮上写「导入 N 条」用。 */
export function previewTotals(categories: readonly CategoryPreview[]) {
  return categories.reduce(
    (sum, category) => ({
      added: sum.added + category.counts.added,
      conflicts: sum.conflicts + category.counts.conflicts,
      skipped: sum.skipped + category.counts.skipped,
    }),
    { added: 0, conflicts: 0, skipped: 0 },
  )
}

/**
 * 冲突行的选择；没选的按「保留现有」（不动本机，最安全）。例外：本机那一条是空的（新装时自带的空「自选」），
 * 默认「换成导入的」——在一台新电脑上恢复备份，保留一张空列表没有意义，丢掉的也只是空的；人照样能改回保留。
 */
export function choiceOf(choices: Readonly<Record<string, Choice>>, row: PreviewRow): Choice {
  const chosen = choices[row.id]
  if (chosen) return chosen
  return row.state.status === 'conflict' && row.state.existing.empty && !row.state.existing.replaceBlocked
    ? 'replace'
    : 'keep'
}

/** 「两个都留」时导入的那份换个名字：数据源的标识是 id（a-z0-9 与 - _），加「-2」；其余是名字，加「 (2)」。 */
export function uniqueName(base: string, taken: ReadonlySet<string>, style: 'paren' | 'dash'): string {
  for (let n = 2; ; n += 1) {
    const candidate = style === 'dash' ? `${base}-${n}` : `${base} (${n})`
    if (!taken.has(candidate)) return candidate
  }
}

export type ImportStep =
  /** 新建；rename 给了就用这个名字（「两个都留」）。 */
  | { op: 'create'; row: PreviewRow; rename: string | null }
  /** 换成导入的：ref 是本机那一条的标识。 */
  | { op: 'replace'; row: PreviewRow; ref: string }

/**
 * 预览加选择 → 要做的写入，按类别的次序、类内按文件里的次序。整类有毛病的不写；跳过、内容一样、重复的不写；
 * 冲突选「保留现有」的不写。不能导的类（problem 不是 null）一条也不出。
 */
export function planSteps(
  categories: readonly CategoryPreview[],
  choices: Readonly<Record<string, Choice>>,
  excluded: ReadonlySet<CategoryId> = new Set(),
) {
  const steps: ImportStep[] = []
  for (const category of categories) {
    // 扩展只有清单：识别出来没装的，人去「扩展」页装（要看权限、确认），这里不写。
    if (category.problem || excluded.has(category.id) || category.id === 'extensions') continue
    const taken = new Set<string>()
    for (const row of category.rows) {
      if (row.state.status === 'conflict' || row.state.status === 'same') taken.add(row.state.existing.key)
      if (row.key !== null) taken.add(row.key)
    }
    const style = category.id === 'sources' ? 'dash' : 'paren'
    for (const row of category.rows) {
      if (row.state.status === 'new') steps.push({ op: 'create', row, rename: null })
      if (row.state.status !== 'conflict') continue
      const chosen = choiceOf(choices, row)
      const blocked =
        (chosen === 'replace' && row.state.existing.replaceBlocked) || (chosen === 'both' && row.state.existing.single)
      const choice = blocked ? 'keep' : chosen
      if (choice === 'replace') steps.push({ op: 'replace', row, ref: row.state.existing.ref })
      if (choice === 'both') {
        const rename = uniqueName(row.key ?? row.label, taken, style)
        taken.add(rename)
        steps.push({ op: 'create', row, rename })
      }
    }
  }
  return steps
}

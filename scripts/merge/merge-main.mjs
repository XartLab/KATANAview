// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm merge:main`（#1346）：在当前分支上合进最新 origin/main，机械冲突自动解，真冲突列出来、停下。
// 自动解（resolvers.mjs 里有规则与理由）：
// - 文案目录（src 下所有 locales/*.po：src/i18n/locales 与按面板拆开的 src/panels/<面板>/locales，#1320）：两边条目取并集，再跑 `pnpm i18n:extract`（lingui extract --clean）去掉没人用的、排好序；
// - docs/parity 的统计表：取 main 的；表正文的行按第一列编号三方合并（两边改了不同的行都留，同一行改得不一样才算冲突）；
// - docs/architecture/adr/README.md 的索引表：按编号取并集、按编号排；
// - .github/ 与 scripts/ci/ 的冲突：取 main 的（基础设施只有一个主人），输出里列出丢掉的文件；
// - .changes/unreleased 撞名的片段：分支这一边改名，内容不动。
// 其余冲突一律不碰：列出文件，退出码 1，合并停在进行中的状态，人解完 `git commit` 即可。
// 用法：pnpm merge:main [ref] [--no-fetch] [--no-checks]   ref 默认 origin/main
//   MERGE_MAIN_EXTRACT   换掉 .po 去重排序的命令（默认 pnpm i18n:extract，空串=不跑）
//   MERGE_MAIN_CHECKS    换掉解完后的检查（默认 pnpm lint:i18n && pnpm lint:docs，空串=不跑）
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitOut, sh } from './git.mjs'
import {
  applyTranslations,
  changedTranslations,
  collectTranslations,
  fillTranslations,
  freeFragmentName,
  isInfraPath,
  mergePo,
  resolveAdrIndex,
  resolveParityConflicts,
  resolveParityRows,
} from './resolvers.mjs'

export const DEFAULT_EXTRACT = 'pnpm i18n:extract'
export const DEFAULT_CHECKS = 'pnpm lint:i18n && pnpm lint:docs'

/** 文案目录按面板拆成多份（#1320）：src 下任何一层的 locales/<语言>.po 都认。 */
const PO = /^src\/(?:[^/]+\/)*locales\/[^/]+\.po$/
const PO_PATHSPEC = ':(glob)src/**/locales/*.po'
const FRAGMENT = /^\.changes\/unreleased\/[^/]+\.ya?ml$/
const PARITY = /^docs\/parity\/[^/]+\.md$/
const ADR_INDEX = 'docs/architecture/adr/README.md'

/** src 下所有 locales/<语言>.po（相对 cwd），按语言分组：{ 'en.po': ['src/i18n/locales/en.po', ...], ... }。 */
function poFilesByLocale(cwd) {
  const groups = {}
  for (const path of readdirSync(join(cwd, 'src'), { recursive: true, encoding: 'utf8' })) {
    const file = `src/${path.replaceAll('\\', '/')}`
    if (PO.test(file)) (groups[file.slice(file.lastIndexOf('/') + 1)] ??= []).push(file)
  }
  return groups
}

/** 工作区里所有 .po 已有的译文，按语言分开收（extract 前调用）。 */
function collectPoTranslations(cwd) {
  const out = {}
  for (const [locale, files] of Object.entries(poFilesByLocale(cwd)))
    out[locale] = collectTranslations(files.map((file) => readFileSync(join(cwd, file), 'utf8')))
  return out
}

/** 把 collectPoTranslations 收来的译文填回 extract 之后留空的条目，返回填了几条。 */
function fillPoTranslations(cwd, carried) {
  let total = 0
  for (const [locale, files] of Object.entries(poFilesByLocale(cwd))) {
    for (const file of files) {
      const before = readFileSync(join(cwd, file), 'utf8')
      const { text, filled } = fillTranslations(before, carried[locale] ?? new Map())
      if (filled > 0) writeFileSync(join(cwd, file), text)
      total += filled
    }
  }
  return total
}

/** 把两边改过的译文写进所有份里的同一条（见 changedTranslations），返回改了几处。 */
function applyPoChanges(cwd, desired) {
  let total = 0
  for (const [locale, files] of Object.entries(poFilesByLocale(cwd))) {
    if (!desired[locale]) continue
    for (const file of files) {
      const { text, changed } = applyTranslations(readFileSync(join(cwd, file), 'utf8'), desired[locale])
      if (changed > 0) writeFileSync(join(cwd, file), text)
      total += changed
    }
  }
  return total
}

/**
 * 跑 extract，并把它搬动条目时丢掉的译文补回来。extract 把条目搬到现在该在的那份目录（文案目录按面板拆开后，旧版式分支的新条目
 * 要搬进面板的目录），搬过去的译文是空的：先从所有份里收、后填回（#1568）。成功返回 true。
 */
function extractCarrying(cwd, extract, desired, log) {
  const carried = collectPoTranslations(cwd)
  log(`跑 ${extract} ...`)
  if (sh(cwd, extract) !== 0) return false
  const filled = fillPoTranslations(cwd, carried)
  if (filled > 0) log(`extract 搬动了条目：${filled} 条译文填回新位置。`)
  const changed = applyPoChanges(cwd, desired)
  if (changed > 0) log(`某一边改过的译文：${changed} 处在别的目录里的同一条也改了。`)
  return true
}

/** `git ls-files -u` → Map<路径, Set<阶段>>（1=祖先，2=分支，3=被合进来的）。 */
function unmergedFiles(cwd) {
  const map = new Map()
  for (const entry of git(cwd, ['ls-files', '-u', '-z']).out.split('\0')) {
    const m = /^\d+ [0-9a-f]+ (\d)\t(.+)$/.exec(entry)
    if (!m) continue
    if (!map.has(m[2])) map.set(m[2], new Set())
    map.get(m[2]).add(Number(m[1]))
  }
  return map
}

const stage = (cwd, n, file) => git(cwd, ['show', `:${n}:${file}`]).out

export function isDirty(cwd) {
  return gitOut(cwd, ['status', '--porcelain', '--untracked-files=no']) !== ''
}

/**
 * 把 ref 合进当前分支，机械冲突自动解。
 * @returns {{ ref: string, upToDate: boolean, committed: boolean, conflicts: string[], errors: string[],
 *   resolved: { po: string[], parity: string[], rows: string[], adr: string[], infra: string[],
 *     fragments: { from: string, to: string }[] },
 *   rowConflicts: { file: string, keys: string[] }[], notes: string[],
 *   poConflicts: { file: string, msgid: string, ours: string, theirs: string }[] }}
 */
export function mergeInto({ cwd, ref, message, extract = DEFAULT_EXTRACT, log = () => {} }) {
  const result = {
    ref,
    upToDate: false,
    committed: false,
    conflicts: [],
    errors: [],
    resolved: { po: [], parity: [], rows: [], adr: [], infra: [], fragments: [] },
    rowConflicts: [],
    notes: [],
    poConflicts: [],
  }
  const args = ['merge', '--no-ff', '--no-edit']
  if (message) args.push('-m', message)
  const merged = git(cwd, [...args, ref], { allowFail: true })
  if (merged.status === 0) {
    result.upToDate = /Already up to date/.test(merged.out)
    result.committed = !result.upToDate
    // 没有冲突也可能要 extract（#1568）：旧版式分支在大目录新增的条目，git 自己合得干净，但按面板拆开后它们该在面板的目录里。
    if (
      result.committed &&
      extract &&
      gitOut(cwd, ['diff', '--name-only', 'HEAD^1', 'HEAD', '--', PO_PATHSPEC]) !== ''
    ) {
      if (!extractCarrying(cwd, extract, {}, log)) {
        result.errors.push(
          `${extract} 失败：合并已提交，修好后手动跑一次，再 git add '${PO_PATHSPEC}' && git commit --amend --no-edit`,
        )
        return result
      }
      git(cwd, ['add', '--', PO_PATHSPEC])
      if (gitOut(cwd, ['status', '--porcelain', '--untracked-files=no']) !== '') {
        git(cwd, ['commit', '--amend', '--no-edit'])
        log('extract 动了文案目录，已并进合并提交。')
      }
    }
    return result
  }
  const unmerged = unmergedFiles(cwd)
  if (unmerged.size === 0)
    throw new Error(`git merge ${ref} 失败，但没有冲突文件：${(merged.err || merged.out).trim()}`)

  /** 两边相对祖先改过的译文，按语言（文件名）攒；extract 之后写进所有份里的同一条。 */
  const desired = {}
  for (const [file, stages] of unmerged) {
    const has = (...ns) => ns.every((n) => stages.has(n))
    if (PO.test(file) && has(2, 3)) {
      const base = has(1) ? stage(cwd, 1, file) : ''
      const r = mergePo(base, stage(cwd, 2, file), stage(cwd, 3, file))
      const locale = file.slice(file.lastIndexOf('/') + 1)
      desired[locale] = new Map([
        ...(desired[locale] ?? []),
        ...changedTranslations(base, stage(cwd, 2, file), stage(cwd, 3, file)),
      ])
      writeFileSync(join(cwd, file), r.text)
      git(cwd, ['add', file])
      result.resolved.po.push(file)
      for (const c of r.conflicts) result.poConflicts.push({ file, ...c })
    } else if (FRAGMENT.test(file) && has(2, 3) && !has(1)) {
      const dir = file.slice(0, file.lastIndexOf('/'))
      const taken = new Set(readdirSync(join(cwd, dir)))
      const renamed = freeFragmentName(file.slice(dir.length + 1), taken)
      writeFileSync(join(cwd, dir, renamed), stage(cwd, 2, file))
      writeFileSync(join(cwd, file), stage(cwd, 3, file))
      git(cwd, ['add', file, `${dir}/${renamed}`])
      result.resolved.fragments.push({ from: file, to: `${dir}/${renamed}` })
    } else if (PARITY.test(file) && has(2, 3)) {
      const original = readFileSync(join(cwd, file), 'utf8')
      const stats = resolveParityConflicts(original, file)
      const rows = resolveParityRows(stats.text, has(1) ? stage(cwd, 1, file) : '')
      if (stats.resolved > 0) result.resolved.parity.push(file)
      if (rows.resolved > 0) result.resolved.rows.push(file)
      if (rows.text !== original) writeFileSync(join(cwd, file), rows.text)
      result.notes.push(...rows.notes.map((n) => `${file} ${n}`))
      if (rows.remaining === 0) git(cwd, ['add', file])
      else {
        result.conflicts.push(file)
        if (rows.conflictKeys.length > 0) result.rowConflicts.push({ file, keys: rows.conflictKeys })
      }
    } else if (file === ADR_INDEX && has(2, 3)) {
      const r = resolveAdrIndex(readFileSync(join(cwd, file), 'utf8'), has(1) ? stage(cwd, 1, file) : '')
      if (r.resolved > 0 || r.conflictKeys.length > 0) writeFileSync(join(cwd, file), r.text)
      if (r.resolved > 0) result.resolved.adr.push(file)
      if (r.remaining === 0) git(cwd, ['add', file])
      else {
        result.conflicts.push(file)
        if (r.conflictKeys.length > 0) result.rowConflicts.push({ file, keys: r.conflictKeys })
      }
    } else if (isInfraPath(file)) {
      // main 删了它：跟着删；否则取 main 的那一版
      if (has(3)) git(cwd, ['checkout', '--theirs', '--', file])
      git(cwd, has(3) ? ['add', '--', file] : ['rm', '-q', '-f', '--', file])
      result.resolved.infra.push(file)
    } else result.conflicts.push(file)
  }

  if (result.conflicts.length > 0) {
    if (result.resolved.po.length > 0)
      log(
        '还有真冲突没解：.po 已取并集，`pnpm i18n:extract` 等冲突解完再跑（它把新条目搬进各面板的目录时译文是空的，到对应的 en.po 补）。',
      )
    return result
  }
  if (result.resolved.po.length > 0 && extract) {
    if (!extractCarrying(cwd, extract, desired, log)) {
      result.errors.push(`${extract} 失败：合并停在进行中，修好后手动 git add '${PO_PATHSPEC}' && git commit`)
      return result
    }
    git(cwd, ['add', '--', PO_PATHSPEC])
  }
  git(cwd, ['commit', '--no-edit'])
  result.committed = true
  return result
}

/** 打印一次合并的结果。 */
export function describeResult(r) {
  const lines = []
  if (r.upToDate) lines.push(`已经包含 ${r.ref}，没有要合的。`)
  for (const f of r.resolved.po) lines.push(`自动解 ${f}：两边条目取并集`)
  for (const f of r.resolved.parity) lines.push(`自动解 ${f}：统计取 main 的`)
  for (const f of r.resolved.rows) lines.push(`自动解 ${f}：表格行按编号三方合并`)
  for (const f of r.resolved.adr) lines.push(`自动解 ${f}：索引行按编号取并集、排序`)
  for (const n of r.notes) lines.push(`  注意：${n}`)
  for (const f of r.resolved.fragments) lines.push(`自动解片段撞名：分支的片段改名为 ${f.to}`)
  if (r.poConflicts.length > 0) {
    lines.push('同一条文案两边译文不同，取了分支这一边（请确认）：')
    for (const c of r.poConflicts)
      lines.push(
        `  ${c.file} ${c.msgid}\n    分支：${c.ours.replaceAll('\n', ' ')}\n    main：${c.theirs.replaceAll('\n', ' ')}`,
      )
  }
  if (r.resolved.infra.length > 0) {
    lines.push(
      `取了 main 的（${r.resolved.infra.length} 个文件，PR 里这些改动被丢掉了，要改基础设施请开 area:infra 票）：`,
      ...r.resolved.infra.map((f) => `  ${f}`),
    )
  }
  for (const c of r.rowConflicts)
    lines.push(`${c.file} 同一行两边改得不一样（只有这些行留着冲突标记）：${c.keys.join('、')}`)
  if (r.conflicts.length > 0) {
    lines.push('真冲突，没有碰，请手动解：', ...r.conflicts.map((f) => `  ${f}`))
    lines.push('解完 git add 这些文件，再 git commit。')
  }
  for (const e of r.errors) lines.push(e)
  return lines.join('\n')
}

function main() {
  const argv = process.argv.slice(2)
  const flags = new Set(argv.filter((a) => a.startsWith('--')))
  const ref = argv.find((a) => !a.startsWith('--')) ?? 'origin/main'
  const cwd = process.cwd()
  if (isDirty(cwd)) {
    console.error('工作区有没提交的改动，先提交或还原再合。')
    process.exit(2)
  }
  if (!flags.has('--no-fetch') && ref === 'origin/main') {
    console.log('git fetch origin main ...')
    git(cwd, ['fetch', 'origin', 'main'])
  }
  const r = mergeInto({
    cwd,
    ref,
    extract: process.env.MERGE_MAIN_EXTRACT ?? DEFAULT_EXTRACT,
    log: (s) => console.log(s),
  })
  console.log(describeResult(r))
  if (r.conflicts.length > 0 || r.errors.length > 0) process.exit(1)
  const checks = flags.has('--no-checks') ? '' : (process.env.MERGE_MAIN_CHECKS ?? DEFAULT_CHECKS)
  const touched = Object.values(r.resolved).some((list) => list.length > 0)
  if (checks && touched) {
    console.log(`机械解过冲突，跑 ${checks} ...`)
    if (sh(cwd, checks) !== 0) {
      console.error('检查没过：机械解的结果有问题，已经提交的合并提交请检查。')
      process.exit(1)
    }
  }
  console.log(r.committed ? `合并完成：${gitOut(cwd, ['rev-parse', '--short', 'HEAD'])}` : '无需合并。')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()

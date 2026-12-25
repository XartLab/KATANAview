// SPDX-License-Identifier: AGPL-3.0-only
// 文案目录检查（`pnpm lint:i18n` 的一项，#1320）。文案目录按面板拆成多份（lingui.config.ts），同一条文案（同上下文、同源文）
// 被不同面板的代码各写一次时，会出现在多份目录里；运行时合并时后面的盖前面的（src/i18n/builtin-catalogs.ts），
// 所以几份里的译文必须一样，否则显示哪个要看文件名排序。这里查出同一语言里「同一条文案、不同译文」并失败。
// `lingui check sync` 管目录与源码同步，这里管多份目录之间不打架；新用户那条路（连接 → 启停 → 风控，范围见 REQUIRED_ENGLISH）的英文不许留空；
// 其余页面的英文缺译不在门禁里（2026-11-14 先做中文，`pnpm i18n:missing` 单独查）。
// 用法：node scripts/check-i18n-catalogs.mjs   检查（有问题 exit 1，逐条打出 语言、文案、两份目录各自的译文；缺英文的打出目录、源文与引用它的文件）
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(fileURLToPath(import.meta.url), '../..')

/** PO 里一行引号字符串的内容（转义写法同 JSON 的子集：\" \\ \n \t）。 */
const unquote = (line) => JSON.parse(line.slice(line.indexOf('"')))

/** 一份 .po 文本里的条目：{ context, msgid, msgstr }。跳过文件头和废弃条目（#~）。 */
export function parseEntries(text) {
  const entries = []
  for (const block of text.split(/\r?\n\r?\n/)) {
    let context = null
    let msgid = null
    let msgstr = null
    let field = null
    let obsolete = false
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('#~')) obsolete = true
      else if (line.startsWith('msgctxt ')) {
        field = 'msgctxt'
        context = unquote(line)
      } else if (line.startsWith('msgid ')) {
        field = 'msgid'
        msgid = unquote(line)
      } else if (line.startsWith('msgstr')) {
        field = 'msgstr'
        msgstr = unquote(line)
      } else if (line.startsWith('"')) {
        if (field === 'msgctxt') context += unquote(line)
        else if (field === 'msgid') msgid += unquote(line)
        else if (field === 'msgstr') msgstr += unquote(line)
      }
    }
    if (obsolete || msgid === null || msgid === '' || msgstr === null) continue
    entries.push({ context, msgid, msgstr })
  }
  return entries
}

/**
 * 几份目录之间的冲突：同一种语言里，同上下文、同源文的条目在两份文件里译文不一样。
 * files 是 [{ path, text }]，语言取文件名（zh-CN.po、en.po）。msgstr 留空的（英文还没填）不算冲突，合并时有内容的那份生效。
 */
export function findConflicts(files) {
  const seen = new Map()
  const conflicts = []
  for (const { path, text } of files) {
    const locale = basename(path, '.po')
    for (const { context, msgid, msgstr } of parseEntries(text)) {
      if (msgstr === '') continue
      const key = `${locale}\u0000${context ?? ''}\u0000${msgid}`
      const first = seen.get(key)
      if (!first) seen.set(key, { path, msgstr })
      else if (first.msgstr !== msgstr) {
        conflicts.push({ locale, context, msgid, a: { path: first.path, msgstr: first.msgstr }, b: { path, msgstr } })
      }
    }
  }
  return conflicts
}

/** 英文必须填的源文件：连接对话框与连接状态、运行中心、风控（亏损限额与交易锁开关）。按条目的 `#:` 出处划范围。 */
export const REQUIRED_ENGLISH =
  /^src\/(connections\/(?!agent\/|sources\/)|shell\/connections\/|shell\/TradeLockToggle\.|panels\/(run-center|loss-limits)\/)|^packages\/service\/src\/engines\//

/** en.po 里出处落在 REQUIRED_ENGLISH 内、msgstr 还空着的条目；一条出处在范围内就算。 */
export function findUntranslated(files) {
  const missing = []
  for (const { path, text } of files) {
    if (basename(path) !== 'en.po') continue
    for (const block of text.split(/\r?\n\r?\n/)) {
      const [entry] = parseEntries(block)
      if (!entry || entry.msgstr !== '') continue
      const sources = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('#: '))
        .flatMap((line) => line.slice(3).split(' '))
        .filter((source) => REQUIRED_ENGLISH.test(source))
      if (sources.length > 0) missing.push({ path, context: entry.context, msgid: entry.msgid, sources })
    }
  }
  return missing
}

/** src 下所有 locales/*.po（相对仓库根，排好序）。 */
export function catalogFiles(root = ROOT) {
  const src = join(root, 'src')
  return readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => /(^|\/)locales\/[^/]+\.po$/.test(path))
    .sort()
    .map((path) => `src/${path}`)
}

function readCatalogs(root) {
  return catalogFiles(root).map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }))
}

export function check(root = ROOT) {
  return findConflicts(readCatalogs(root))
}

export function checkUntranslated(root = ROOT) {
  return findUntranslated(readCatalogs(root))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const conflicts = check()
  const missing = checkUntranslated()
  if (conflicts.length > 0) {
    console.error(`同一条文案在不同目录里译文不一样（${conflicts.length} 条）：改成一样，或让两处用同一份文案。`)
    for (const { locale, context, msgid, a, b } of conflicts) {
      console.error(`\n[${locale}] ${context ? `(${context}) ` : ''}${JSON.stringify(msgid)}`)
      console.error(`  ${a.path}: ${JSON.stringify(a.msgstr)}`)
      console.error(`  ${b.path}: ${JSON.stringify(b.msgstr)}`)
    }
  }
  if (missing.length > 0) {
    console.error(`连接、启停、风控这条路上有英文没填（${missing.length} 条）：在下面的 en.po 里补 msgstr。`)
    for (const { path, context, msgid, sources } of missing) {
      console.error(`\n${path}: ${context ? `(${context}) ` : ''}${JSON.stringify(msgid)}`)
      console.error(`  #: ${sources.join(' ')}`)
    }
  }
  if (conflicts.length > 0 || missing.length > 0) process.exit(1)
  console.log('文案目录之间没有译文冲突；连接、启停、风控的英文没有留空。')
}

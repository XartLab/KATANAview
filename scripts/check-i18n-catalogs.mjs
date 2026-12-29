// SPDX-License-Identifier: AGPL-3.0-only
// 文案目录检查（`pnpm lint:i18n` 的一项，#1320）。文案目录按面板拆成多份（lingui.config.ts），同一条文案（同上下文、同源文）
// 被不同面板的代码各写一次时，会出现在多份目录里；运行时合并时后面的盖前面的（src/i18n/builtin-catalogs.ts），
// 所以几份里的译文必须一样，否则显示哪个要看文件名排序。这里查出同一语言里「同一条文案、不同译文」并失败。
// 写了显式编号的文案（id + message）在中文目录里另存一份，界面显示的是目录那份：只改代码、不改目录，界面还是旧字，而
// `lingui check sync` 不报。这里把两边对一遍，不一样就失败（带 ${} 占位的模板串不比）。
// 同时对英文目录（en.po）查两项结构性质量红线：
//   1. ICU 占位符一致与花括号配对（findPlaceholderMismatches）：译文里的占位符集合必须与同目录 zh-CN.po 一致，拦截错位翻译与花括号残缺。
//   2. 弯引号禁令（findCurlyQuotes）：英文译文只用直引号 ' / "（见 docs/contributing/i18n.md），不混入 ‘ ’ “ ”。
// `lingui check sync` 管目录与源码同步，这里管多份目录之间不打架；新用户那条路（连接 → 启停 → 风控，范围见 NEW_USER_PATH）的英文缺译只列出来提醒，不变红；
// 英文缺译不进门禁（2026-11-14 先做中文，`pnpm i18n:missing` 单独查）。
// 用法：node scripts/check-i18n-catalogs.mjs   检查（有问题 exit 1，逐条打出 语言、文案、两份目录各自的译文；缺英文的只打出目录、源文与引用它的文件，exit 0）
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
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
 * 提取 ICU MessageFormat 里的占位符变量名（去重排序）；花括号不配对返回 null。
 * 正确跳过 JSON 字面量示例（如 `{ "name": "…" }`）以及 plural/select 的分支体 `{alert}`，
 * 同时递归收集分支体内部的嵌套占位符（如 `{length, plural, one {# {label} record} other {# {label} records}}`）。
 */
export function extractIcuVariables(message) {
  const vars = new Set()

  function parseSegment(start, stopOnClose) {
    let i = start
    while (i < message.length) {
      const ch = message[i]
      if (ch === '}') {
        if (stopOnClose) return i + 1
        return -1
      }
      if (ch === '{') {
        const next = parseBrace(i)
        if (next < 0) return -1
        i = next
      } else {
        i++
      }
    }
    return stopOnClose ? -1 : i
  }

  function skipLiteralBrace(openPos) {
    let depth = 0
    for (let i = openPos; i < message.length; i++) {
      if (message[i] === '{') depth++
      else if (message[i] === '}') {
        depth--
        if (depth === 0) return i + 1
      }
    }
    return -1
  }

  function parseBrace(openPos) {
    let i = openPos + 1
    // Must start directly with a valid ICU identifier ([A-Za-z0-9_]+)
    const idMatch = /^[A-Za-z0-9_]+/.exec(message.slice(i))
    if (!idMatch) return skipLiteralBrace(openPos)
    const name = idMatch[0]
    i += name.length
    while (i < message.length && message[i] === ' ') i++
    if (i < message.length && message[i] === '}') {
      vars.add(name)
      return i + 1
    }
    if (i >= message.length || message[i] !== ',') return skipLiteralBrace(openPos)

    vars.add(name)
    i++ // skip ','
    while (i < message.length && message[i] === ' ') i++
    const typeMatch = /^[a-z]+/.exec(message.slice(i))
    const kind = typeMatch ? typeMatch[0] : ''
    if (kind === 'plural' || kind === 'select' || kind === 'selectordinal') {
      i += kind.length
      while (i < message.length && message[i] === ' ') i++
      if (message[i] !== ',') return skipLiteralBrace(openPos)
      i++ // skip ','
      while (i < message.length) {
        while (i < message.length && /\s/.test(message[i])) i++
        if (message[i] === '}') return i + 1
        // Skip offset:N or branch selector token (e.g. one, other, =0)
        while (i < message.length && !/[\s{}]/.test(message[i])) i++
        while (i < message.length && /\s/.test(message[i])) i++
        if (message[i] === '{') {
          const afterBranch = parseSegment(i + 1, true)
          if (afterBranch < 0) return -1
          i = afterBranch
        }
      }
      return -1
    }
    // Simple formatter like {x, number} or {x, date, short}
    return skipLiteralBrace(openPos)
  }

  const end = parseSegment(0, false)
  if (end < 0) return null
  return [...vars].sort((a, b) => a.localeCompare(b))
}

const CURLY_QUOTES = /[\u2018\u2019\u201c\u201d]/

/** en.po 非空译文与同目录 zh-CN.po 的占位符不一致或花括号未闭合。 */
export function findPlaceholderMismatches(files) {
  const zhByDir = new Map()
  for (const { path, text } of files) {
    if (basename(path) !== 'zh-CN.po') continue
    const map = new Map()
    for (const { context, msgid, msgstr } of parseEntries(text)) {
      map.set(`${context ?? ''}\u0000${msgid}`, msgstr || msgid)
    }
    zhByDir.set(dirname(path), map)
  }
  const problems = []
  for (const { path, text } of files) {
    if (basename(path) !== 'en.po') continue
    const zhMap = zhByDir.get(dirname(path))
    for (const { context, msgid, msgstr } of parseEntries(text)) {
      if (msgstr === '') continue
      const source = zhMap?.get(`${context ?? ''}\u0000${msgid}`) ?? msgid
      const expected = extractIcuVariables(source)
      const actual = extractIcuVariables(msgstr)
      if (actual === null) {
        problems.push({ path, context, msgid, source, msgstr, expected, actual: null, reason: 'unbalanced-braces' })
      } else if (expected !== null && JSON.stringify(expected) !== JSON.stringify(actual)) {
        problems.push({ path, context, msgid, source, msgstr, expected, actual, reason: 'placeholder-mismatch' })
      }
    }
  }
  return problems
}

/** en.po 非空译文里的弯引号（‘ ’ “ ”）；docs/contributing/i18n.md 规定英文用直引号 ' / "。 */
export function findCurlyQuotes(files) {
  const problems = []
  for (const { path, text } of files) {
    if (basename(path) !== 'en.po') continue
    for (const { context, msgid, msgstr } of parseEntries(text)) {
      if (msgstr !== '' && CURLY_QUOTES.test(msgstr)) {
        problems.push({ path, context, msgid, msgstr })
      }
    }
  }
  return problems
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

/** 缺英文时要提醒的源文件：连接对话框与连接状态、运行中心、风控（亏损限额与交易锁开关）。按条目的 `#:` 出处划范围。 */
export const NEW_USER_PATH =
  /^src\/(connections\/(?!agent\/|sources\/)|shell\/connections\/|shell\/TradeLockToggle\.|panels\/(run-center|loss-limits)\/)|^packages\/service\/src\/engines\//

/** en.po 里出处落在 NEW_USER_PATH 内、msgstr 还空着的条目；一条出处在范围内就算。 */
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
        .filter((source) => NEW_USER_PATH.test(source))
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

/** 'x'、"x"、`x` 这种不带占位的字面量的内容（源码里实际出现的转义只有这几种）。 */
const literal = (text) =>
  text.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|[^])/g, (_, char) => {
    if (char.length === 5) return String.fromCharCode(parseInt(char.slice(1), 16))
    return { n: '\n', t: '\t', '\n': '' }[char] ?? char
  })

/** 一份源码里写了显式编号、又不带占位的文案：[{ id, message }]。 */
export function explicitMessages(text) {
  const pattern = /\bid:\s*'([^']+)',\s*message:\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`$\\]|\\.)*`)/g
  return [...text.matchAll(pattern)].map(([, id, message]) => ({ id, message: literal(message) }))
}

/** 代码里的中文与中文目录里存的不一样的（显式编号的文案）；目录里没有的由 `lingui check sync` 报，这里不管。 */
export function findStale(sources, catalogs) {
  const stored = new Map()
  for (const { path, text } of catalogs) {
    if (basename(path) !== 'zh-CN.po') continue
    for (const { msgid, msgstr } of parseEntries(text)) stored.set(msgid, { path, msgstr })
  }
  return sources.flatMap(({ path, text }) =>
    explicitMessages(text).flatMap(({ id, message }) => {
      const entry = stored.get(id)
      return entry && entry.msgstr !== message ? [{ id, path, message, catalog: entry.path, msgstr: entry.msgstr }] : []
    }),
  )
}

/** src 与 packages/<包>/src 下的源码（不含测试），相对仓库根。 */
export function sourceFiles(root = ROOT) {
  const dirs = ['src', ...readdirSync(join(root, 'packages')).map((name) => `packages/${name}/src`)]
  return dirs
    .filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map(
        (path) => `${dir}/${path.replaceAll('\\', '/')}`,
      ),
    )
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.includes('/node_modules/'))
}

const read = (root, paths) => paths.map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }))

export const checkStale = (root = ROOT) => findStale(read(root, sourceFiles(root)), read(root, catalogFiles(root)))

export const checkUntranslated = (root = ROOT) => findUntranslated(read(root, catalogFiles(root)))

export const checkPlaceholders = (root = ROOT) => findPlaceholderMismatches(read(root, catalogFiles(root)))

export const checkCurlyQuotes = (root = ROOT) => findCurlyQuotes(read(root, catalogFiles(root)))

export function check(root = ROOT) {
  return findConflicts(read(root, catalogFiles(root)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const conflicts = check()
  const missing = checkUntranslated()
  const placeholders = checkPlaceholders()
  const curly = checkCurlyQuotes()
  if (conflicts.length > 0) {
    console.error(`同一条文案在不同目录里译文不一样（${conflicts.length} 条）：改成一样，或让两处用同一份文案。`)
    for (const { locale, context, msgid, a, b } of conflicts) {
      console.error(`\n[${locale}] ${context ? `(${context}) ` : ''}${JSON.stringify(msgid)}`)
      console.error(`  ${a.path}: ${JSON.stringify(a.msgstr)}`)
      console.error(`  ${b.path}: ${JSON.stringify(b.msgstr)}`)
    }
  }
  if (placeholders.length > 0) {
    console.error(`英文译文的 ICU 占位符与中文源文不一致或花括号未闭合（${placeholders.length} 条）：`)
    for (const { path, context, msgid, expected, actual, msgstr } of placeholders) {
      console.error(`\n${path}: ${context ? `(${context}) ` : ''}${JSON.stringify(msgid)}`)
      console.error(`  expected: ${JSON.stringify(expected)} | actual: ${JSON.stringify(actual)}`)
      console.error(`  msgstr:   ${JSON.stringify(msgstr)}`)
    }
  }
  if (curly.length > 0) {
    console.error(`英文译文包含弯引号（${curly.length} 条）：请统一使用直引号 ' / "（docs/contributing/i18n.md）。`)
    for (const { path, context, msgid, msgstr } of curly) {
      console.error(`\n${path}: ${context ? `(${context}) ` : ''}${JSON.stringify(msgid)}`)
      console.error(`  msgstr: ${JSON.stringify(msgstr)}`)
    }
  }
  if (missing.length > 0) {
    console.warn(`提醒（不挡合）：连接、启停、风控这条路上有英文没填（${missing.length} 条）。`)
    for (const { path, context, msgid, sources } of missing) {
      console.warn(`\n${path}: ${context ? `(${context}) ` : ''}${JSON.stringify(msgid)}`)
      console.warn(`  #: ${sources.join(' ')}`)
    }
  }
  const stale = checkStale()
  if (stale.length > 0) {
    console.error(
      `代码里的文案改了、中文目录没跟着改（${stale.length} 条）：把目录里的 msgstr 改成代码里的 message，英文也一起看。`,
    )
    for (const { id, path, message, catalog, msgstr } of stale) {
      console.error(`\n${id}`)
      console.error(`  ${path}: ${JSON.stringify(message)}`)
      console.error(`  ${catalog}: ${JSON.stringify(msgstr)}`)
    }
  }
  if (conflicts.length > 0 || stale.length > 0 || placeholders.length > 0 || curly.length > 0) process.exit(1)
  console.log('文案目录之间没有译文冲突、没有占位符错配或弯引号，也没有跟代码脱节的。')
}

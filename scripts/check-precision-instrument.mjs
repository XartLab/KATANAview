// SPDX-License-Identifier: AGPL-3.0-only
// Precision Instrument UI 的两条静态门禁（pnpm lint:pi，#1934，依据 design/katana-console/project/precision-instrument.md §2.2、§2.5）：
//   raw-color：组件样式（.css、TSX）里不许写原始色值（#hex、rgb()/rgba()/hsl()/hsla()/oklch()/oklab()/lab()/lch()/hwb()/color()），只能用语义 token。
//     放过：参数里带 var(...) 或 `from`（相对色，底色仍是 token）的函数写法；color-mix() 不在函数表里（混合的原料另外会被查到）。
//     不扫：packages/ui/src/tokens/（token 的定义处）、测试文件。注释里的不算。没查：颜色关键字（white、black 等），误报多、收益低。
//   adhoc-number-format：packages/ui 与 src/panels 的组件（.tsx）里直接用 toFixed / toPrecision / toExponential / toLocaleString / Intl.NumberFormat
//     渲染数值；数值要经 `@katanaview/ui/quant/format`（或应用里 .ts 里的等价格式化）。
//   numeric-without-tabular：同一批组件里，调用了格式化函数（上面那些，或从 quant/format 引入的名字）的文件，既没出现 tabular-nums 的写法
//     （`tabular-nums`、`tabularNums`、`fontVariantNumeric`），也没用到任何「规则里带 font-variant-numeric: tabular-nums」的 CSS 类名。
//     局限：静态读不出祖先元素给的 tabular-nums（比如列表行的类写在别的文件里），这类会误报，记进旧账或写例外注释。
// 已有的违规按「文件 × 规则」记个数在 scripts/precision-instrument-known.json，只许减不许增（做法同 check-browser-practice.mjs 与
// .dependency-cruiser-known-violations.json）；改好了旧的，个数变少也要跑一次 --update 把记录降下来。
// 确需保留的写法：同一行或上一行写 `// pi-allow <规则 id>: <理由>`（CSS 里写 `/* pi-allow … */`），理由必填。
// 用法：node scripts/check-precision-instrument.mjs [--update] [--json]

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const RULES = {
  'raw-color':
    '组件样式里出现原始色值；颜色只能用语义 token（var(--…)），原始值只许写在 token 的定义处（precision-instrument.md §2.5）。',
  'adhoc-number-format':
    '组件里直接用 toFixed / toLocaleString / Intl.NumberFormat 渲染数值；改用 @katanaview/ui/quant/format 或应用里的等价格式化（§2.2）。',
  'numeric-without-tabular':
    '组件调用了数值格式化却没有 tabular-nums（自己的写法或带它的 CSS 类）；数值要等宽数字，行情刷新时才不会挤动邻列（§2.2、§3）。',
}

const COLOR_FUNCTIONS = /\b(rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g
const HEX = /(?<![\w&/#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g
const ADHOC = /\.(?:toFixed|toPrecision|toExponential|toLocaleString)\s*\(|\bIntl\.NumberFormat\b/g
const TABULAR_WRITING = /tabular-nums|tabularNums|fontVariantNumeric/
const ALLOW = /pi-allow\s+([a-z-]+)\s*:\s*(?!\*\/)(\S.*)$/

/** 把注释换成空格（保留换行，行号不变）；字符串内容保留。css 为 true 时只认 C 式块注释。 */
export function stripComments(source, css) {
  let out = ''
  let i = 0
  const blank = (text) => text.replace(/[^\n]/g, ' ')
  while (i < source.length) {
    const two = source.slice(i, i + 2)
    if (!css && two === '//' && source[i - 1] !== ':') {
      const end = source.indexOf('\n', i)
      const stop = end < 0 ? source.length : end
      out += blank(source.slice(i, stop))
      i = stop
    } else if (two === '/*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end < 0 ? source.length : end + 2
      out += blank(source.slice(i, stop))
      i = stop
    } else if (!css && (source[i] === '"' || source[i] === "'" || source[i] === '`')) {
      const quote = source[i]
      let j = i + 1
      while (j < source.length && source[j] !== quote && (quote === '`' || source[j] !== '\n'))
        j += source[j] === '\\' ? 2 : 1
      out += source.slice(i, j + 1)
      i = j + 1
    } else {
      out += source[i]
      i += 1
    }
  }
  return out.slice(0, source.length)
}

/** 从 CSS 里取出「规则体里写了 font-variant-numeric: tabular-nums」的类名。 */
export function tabularClasses(css) {
  const classes = new Set()
  const text = stripComments(css, true)
  for (const [, selector, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/font-variant-numeric\s*:[^;]*tabular-nums/.test(body)) continue
    for (const [, name] of selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) classes.add(name)
  }
  return classes
}

const lineOf = (text, offset) => text.slice(0, offset).split('\n').length - 1

/**
 * 一份源码里的违规：[{ rule, line, text }]。
 * @param {string} source
 * @param {{ kind: 'css' | 'tsx', numbers: boolean, tabular: Set<string> }} options
 *   numbers：是否查数字两条规则（只查 packages/ui 与 src/panels 的组件）；tabular：全仓库带 tabular-nums 的 CSS 类名。
 */
export function lintSource(source, { kind, numbers, tabular }) {
  const lines = source.split(/\r?\n/)
  const text = stripComments(source, kind === 'css')
  const allowed = (index, rule) => {
    for (const probe of [index, index - 1]) {
      const match = probe >= 0 && lines[probe].match(ALLOW)
      if (match && match[1] === rule) return true
    }
    return false
  }
  const findings = []
  const add = (rule, offset) => {
    const index = lineOf(text, offset)
    if (!allowed(index, rule)) findings.push({ rule, line: index + 1, text: (lines[index] ?? '').trim().slice(0, 160) })
  }
  HEX.lastIndex = 0
  for (const match of text.matchAll(HEX)) {
    if (text.slice(Math.max(0, match.index - 4), match.index) === 'url(') continue
    add('raw-color', match.index)
  }
  for (const match of text.matchAll(COLOR_FUNCTIONS)) {
    const args = match[2]
    if (/\bvar\(/.test(args) || /^\s*from\b/.test(args)) continue
    // color(display-p3 …) 之外的 color() 也算；这里只拦「参数全是字面值」的写法。
    add('raw-color', match.index)
  }
  if (kind === 'tsx' && numbers) {
    const adhoc = [...text.matchAll(ADHOC)]
    for (const match of adhoc) add('adhoc-number-format', match.index)
    const formatNames = []
    for (const match of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"][^'"]*quant\/format[^'"]*['"]/g))
      for (const name of match[1].split(',')) {
        const clean = name
          .trim()
          .split(/\s+as\s+/)
          .pop()
        if (/^format\w*$/.test(clean ?? '')) formatNames.push(clean)
      }
    let firstCall = adhoc[0]?.index
    for (const name of formatNames) {
      const at = text.search(new RegExp(`\\b${name}\\s*\\(`))
      if (at >= 0 && (firstCall === undefined || at < firstCall)) firstCall = at
    }
    if (firstCall !== undefined && !TABULAR_WRITING.test(text)) {
      const usesClass = [...tabular].some((name) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(text))
      if (!usesClass) add('numeric-without-tabular', firstCall)
    }
  }
  // 缺理由或未知规则的例外注释本身算违规。
  lines.forEach((line, index) => {
    const marker = line.match(/pi-allow\s+([^\s:*]*)\s*:?\s*(.*)$/)
    if (!marker) return
    if (!RULES[marker[1]])
      findings.push({ rule: 'allow-invalid', line: index + 1, text: `未知规则 ${marker[1] || '(空)'}` })
    else if (!/\S/.test(marker[2].replace(/\*\/\s*$/, '')))
      findings.push({ rule: 'allow-invalid', line: index + 1, text: `allow ${marker[1]} 缺理由` })
  })
  return findings.sort((x, y) => x.line - y.line)
}

const COUNTED = new Set(Object.keys(RULES))

export function countFindings(findings) {
  const counts = {}
  for (const { file, rule } of findings) {
    if (!COUNTED.has(rule)) continue
    counts[file] ??= {}
    counts[file][rule] = (counts[file][rule] ?? 0) + 1
  }
  return counts
}

/** grown 是比记录多的（新写的违规），shrunk 是比记录少的（改好了，要 --update 降记录）。 */
export function compareCounts(known, now) {
  const grown = []
  const shrunk = []
  for (const file of [...new Set([...Object.keys(known), ...Object.keys(now)])].sort()) {
    for (const rule of COUNTED) {
      const before = known[file]?.[rule] ?? 0
      const after = now[file]?.[rule] ?? 0
      if (after > before) grown.push({ file, rule, known: before, now: after })
      if (after < before) shrunk.push({ file, rule, known: before, now: after })
    }
  }
  return { grown, shrunk }
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const KNOWN = join(ROOT, 'scripts/precision-instrument-known.json')
/** 颜色规则的范围；数字规则只在 NUMBER_DIRS（含 packages/ui/src、src/panels）里。 */
const COLOR_DIRS = ['src', 'packages/ui/src']
const NUMBER_PREFIXES = ['src/panels/', 'packages/ui/src/']
const SKIP_PREFIXES = ['packages/ui/src/tokens/']
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.d\.ts$/

function collectFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') out.push(...collectFiles(path))
    } else if (/\.(css|tsx)$/.test(entry.name) && !SKIP_FILE.test(entry.name)) out.push(path)
  }
  return out
}

export function scanRepo(root = ROOT) {
  const files = COLOR_DIRS.flatMap((dir) =>
    statSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory() ? collectFiles(join(root, dir)) : [],
  )
    .map((path) => ({ path, file: relative(root, path).replaceAll('\\', '/') }))
    .filter(({ file }) => !SKIP_PREFIXES.some((prefix) => file.startsWith(prefix)))
  const tabular = new Set()
  for (const { path } of files)
    if (path.endsWith('.css')) for (const name of tabularClasses(readFileSync(path, 'utf8'))) tabular.add(name)
  const findings = []
  for (const { path, file } of files) {
    const kind = path.endsWith('.css') ? 'css' : 'tsx'
    const numbers = NUMBER_PREFIXES.some((prefix) => file.startsWith(prefix))
    for (const finding of lintSource(readFileSync(path, 'utf8'), { kind, numbers, tabular }))
      findings.push({ file, ...finding })
  }
  return findings
}

function main(argv) {
  const findings = scanRepo()
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ findings }))
    return 0
  }
  const hard = findings.filter((finding) => !COUNTED.has(finding.rule))
  const now = countFindings(findings)
  const known = JSON.parse(readFileSync(KNOWN, 'utf8'))
  const { grown, shrunk } = compareCounts(known, now)
  const lineText = (finding) => `  ${finding.file}:${finding.line} [${finding.rule}] ${finding.text}`

  if (argv.includes('--update')) {
    if (grown.length > 0 || hard.length > 0) {
      console.error('有新增的违规，不能用 --update 记进旧账；先改掉：')
      for (const g of grown) console.error(`  ${g.file} [${g.rule}] ${g.known} → ${g.now}`)
      for (const finding of hard) console.error(lineText(finding))
      return 1
    }
    writeFileSync(KNOWN, `${JSON.stringify(now, null, 2)}\n`)
    console.log(`已把旧账降到现在的个数（${shrunk.length} 处变少）。`)
    return 0
  }

  let failed = false
  if (hard.length > 0) {
    failed = true
    console.error('写错的例外注释：')
    for (const finding of hard) console.error(lineText(finding))
  }
  if (grown.length > 0) {
    failed = true
    console.error('新增的违规（个数比 scripts/precision-instrument-known.json 里记的多）：')
    for (const g of grown) {
      console.error(`  ${g.file} [${g.rule}] 记录 ${g.known}，现在 ${g.now}：${RULES[g.rule]}`)
      for (const finding of findings.filter((f) => f.file === g.file && f.rule === g.rule))
        console.error(`  ${lineText(finding)}`)
    }
    console.error('确需保留时在同一行或上一行写 // pi-allow <规则 id>: <理由>。')
  }
  if (shrunk.length > 0) {
    failed = true
    console.error(
      '改好了旧账里的写法，个数变少了：跑 node scripts/check-precision-instrument.mjs --update 把记录降下来，一起提交。',
    )
    for (const s of shrunk) console.error(`  ${s.file} [${s.rule}] ${s.known} → ${s.now}`)
  }
  if (failed) return 1
  const total = Object.values(now).reduce((sum, rules) => sum + Object.values(rules).reduce((a, b) => a + b, 0), 0)
  console.log(`Precision Instrument 门禁通过（旧账还剩 ${total} 处，只许减不许增）`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2))

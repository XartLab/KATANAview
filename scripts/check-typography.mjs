// SPDX-License-Identifier: AGPL-3.0-only
// 排版检查（`pnpm lint:structure`，#372）：字号、字体、间距只许走 @katana-ui/tokens 的 tokens.json 里的表。
//   1. 字号：CSS 里不许写数字的 font-size，也不许 font 简写里夹数字字号 / 字面字体族；组件（.tsx）里不许写数字的 fontSize。
//      要字号就引用档位：font: var(--text-档) var(--font-角色)，只要字号用 font-size: var(--text-档-size)。
//   2. 字体：CSS 与组件里不许写字面字体族（@font-face 里声明字体文件的那处除外）；var(--font-角色) 必须是 tokens.json 里登记过的角色，
//      而且只能出现在这个角色的 where 列出的文件里；没人引用的角色必须标 reserved（写明预留的原因），不然就是该删的。
//   3. 间距：CSS 里 padding / margin / gap 的 px 值只许取刻度（tokens.json 的 spacing：space-* 与 0）；负值只许是刻度值的负数。
//      组件里 style 对象的 padding / margin / gap 写数字也同样查。
//   4. 档位引用：var(--text-X) / var(--text-X-size) / var(--text-X-tracking) 里的 X 必须是字号表里有的档（有字距的档才有 -tracking）。
// 例外写在 scripts/typography-allowlist.json，每条带理由；清单里的条目没有对上任何一处（过期了）也算失败，免得清单越攒越长。
// 用法：node scripts/check-typography.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 刻度：tokens.json 的 spacing 里 space-* 的 px 值，加 0。 */
export function spacingScale(tokens) {
  const scale = new Set([0])
  for (const token of tokens.spacing.tokens) {
    if (!token.name.startsWith('space-') || typeof token.value !== 'string') continue
    const match = /^(\d+(?:\.\d+)?)px$/.exec(token.value)
    if (match) scale.add(Number(match[1]))
  }
  return scale
}

const SPACING_PROP =
  /^(?:padding|margin)(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$|^(?:gap|row-gap|column-gap)$/
const NUMERIC_SIZE = /(?:^|[^\w.-])-?\d*\.?\d+(?:px|rem|em|pt)(?![\w-])/
const LITERAL_FAMILY = /["']|\b(?:sans-serif|serif|monospace|system-ui|ui-monospace|ui-sans-serif|cursive|fantasy)\b/

/** 去掉注释，换行保留（行号不变）。 */
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))

/** 把 CSS 拆成声明：{ prop, value, line, atRule }，atRule 是最近一层 @ 规则的名字（@font-face 里的声明不查字体族）。 */
export function declarations(css) {
  const text = stripComments(css)
  const found = []
  const stack = []
  let buffer = ''
  let line = 1
  let start = 1
  for (const char of text) {
    if (char === '\n') line++
    if (char === '{') {
      stack.push(buffer.trim().startsWith('@') ? buffer.trim().split(/[\s(]/)[0] : '')
      buffer = ''
      start = line
    } else if (char === '}' || char === ';') {
      const colon = buffer.indexOf(':')
      if (colon > 0 && stack.length > 0) {
        const prop = buffer.slice(0, colon).trim().toLowerCase()
        if (/^[a-z-]+$/.test(prop))
          found.push({
            prop,
            value: buffer.slice(colon + 1).trim(),
            line: start,
            atRule: stack.findLast(Boolean) ?? '',
          })
      }
      buffer = ''
      start = line
      if (char === '}') stack.pop()
    } else {
      if (buffer.trim() === '' && !/\s/.test(char)) start = line
      buffer += char
    }
  }
  return found
}

/** 值里的 px 数字（含 calc 里的）。 */
const pxNumbers = (value) => [...value.matchAll(/(?<![\w.-])(-?\d*\.?\d+)px/g)].map((match) => Number(match[1]))
const offScale = (value, scale) => pxNumbers(value).filter((n) => !scale.has(Math.abs(n)))

/** 查一份 CSS，返回问题：{ rule, line, text, hint }。 */
export function checkCss(css, scale) {
  const problems = []
  for (const { prop, value, line, atRule } of declarations(css)) {
    const text = `${prop}: ${value}`
    if (prop === 'font-size' && NUMERIC_SIZE.test(value))
      problems.push({ rule: 'font-size', line, text, hint: '字号写档位：font-size: var(--text-档-size)' })
    else if (prop === 'font') {
      if (NUMERIC_SIZE.test(value.replace(/var\([^)]*\)/g, '')))
        problems.push({ rule: 'font-size', line, text, hint: '字号写档位：font: var(--text-档) var(--font-角色)' })
      if (LITERAL_FAMILY.test(value.replace(/var\([^)]*\)/g, '')))
        problems.push({ rule: 'font-family', line, text, hint: '字体族写角色：var(--font-角色)' })
    } else if (prop === 'font-family' && atRule !== '@font-face') {
      if (!/^(?:var\(--font-[\w-]+\)|inherit|initial|unset|revert)$/.test(value))
        problems.push({ rule: 'font-family', line, text, hint: '字体族写角色：font-family: var(--font-角色)' })
    } else if (SPACING_PROP.test(prop) && offScale(value, scale).length > 0)
      problems.push({
        rule: 'spacing',
        line,
        text,
        hint: `间距取刻度（${[...scale].sort((a, b) => a - b).join(' · ')}）：用 var(--space-*) 或刻度里的值`,
      })
  }
  return problems
}

/** 查一份 .tsx（只查 style 对象 / 画布 font 字符串里写字面值的）。 */
export function checkTsx(source, scale) {
  const problems = []
  source.split('\n').forEach((raw, index) => {
    const line = index + 1
    const code = raw.replace(/\/\/.*$/, '')
    const text = raw.trim()
    if (/\bfontSize\s*:\s*['"`]?\d/.test(code))
      problems.push({ rule: 'font-size', line, text, hint: '字号走档位的 CSS 类，或 canvasFont(element, 档, 角色)' })
    if (/\bfontFamily\s*:\s*['"`]/.test(code))
      problems.push({ rule: 'font-family', line, text, hint: '字体族读 --font-角色，不写字面值' })
    if (/\bfont\s*:\s*['"`][^'"`]*\d(?:\.\d+)?px/.test(code))
      problems.push({ rule: 'font-size', line, text, hint: '画布字体用 canvasFont(element, 档, 角色)' })
    const spacing =
      /\b((?:padding|margin)(?:Top|Right|Bottom|Left|Inline|Block)?|gap|rowGap|columnGap)\s*:\s*(-?\d+(?:\.\d+)?|['"`][^'"`]*['"`])/.exec(
        code,
      )
    if (spacing) {
      const value = spacing[2]
      const numbers = /^['"`]/.test(value) ? pxNumbers(value) : [Number(value)]
      if (numbers.some((n) => !scale.has(Math.abs(n))))
        problems.push({ rule: 'spacing', line, text, hint: '间距取刻度，写 var(--space-*)' })
    }
  })
  return problems
}

/**
 * 字体角色：引用的角色要登记过、只在 where 的文件里出现；没人引用的要标 reserved。
 * usedByPackage：组件库（@katana-ui/react 的 src）自己的件引用的角色名。它们算「有人用」，但 where 只管本仓库的文件，不查包里的
 * （KatanaUI v0.4.0 起 sans-small、num 这类角色只在包里的件用，本仓库不直接引用）。
 */
export function checkFamilies(families, usages, usedByPackage = new Set()) {
  const problems = []
  const used = new Set(usedByPackage)
  for (const [name, family] of Object.entries(families)) {
    if (!family.role || !Array.isArray(family.where) || family.where.length === 0)
      problems.push({
        file: '@katana-ui/tokens/tokens.json',
        text: `font-${name}`,
        hint: '字体角色要写 role（用在哪类文字）和 where（允许出现的文件）',
      })
  }
  for (const { file, name, line } of usages) {
    const family = families[name]
    if (!family) {
      problems.push({
        file,
        line,
        text: `--font-${name}`,
        hint: '这个字体角色没在 tokens.json 的 type.families 里登记',
      })
      continue
    }
    used.add(name)
    if (!family.where.some((prefix) => file.startsWith(prefix)))
      problems.push({
        file,
        line,
        text: `--font-${name}`,
        hint: `font-${name} 的角色是「${family.role.split('。')[0]}」，只许出现在 ${family.where.join('、')}`,
      })
  }
  for (const [name, family] of Object.entries(families)) {
    if (!used.has(name) && !family.reserved)
      problems.push({
        file: '@katana-ui/tokens/tokens.json',
        text: `font-${name}`,
        hint: '没有任何地方引用：要么删掉，要么标 reserved 写明预留的原因',
      })
    if (used.has(name) && family.reserved)
      problems.push({
        file: '@katana-ui/tokens/tokens.json',
        text: `font-${name}`,
        hint: '已经有地方在用了：去掉 reserved',
      })
  }
  return problems
}

/** var(--text-X…) 的档名要在字号表里。 */
export function checkTextRefs(source, scale) {
  const tiers = new Map(scale.map((tier) => [tier.name, tier]))
  const problems = []
  source.split('\n').forEach((raw, index) => {
    for (const match of raw.matchAll(/--text-([a-z]+(?:-[a-z]+)*?)(-size|-tracking)?(?![\w-])/g)) {
      const tier = tiers.get(match[1])
      if (!tier || (match[2] === '-tracking' && !tier.tracking))
        problems.push({ line: index + 1, text: match[0], hint: '字号表（tokens.json 的 type.scale）里没有这一档' })
    }
  })
  return problems
}

function walk(dir, test, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, test, out)
    else if (test(entry.name)) out.push(path)
  }
  return out
}

/** 例外清单：{ rule, file, match, reason }，match 是问题那一行文字里的一段。 */
export function applyAllowlist(problems, allowlist) {
  const hit = new Set()
  const left = problems.filter((problem) => {
    const index = allowlist.findIndex(
      (entry) => entry.rule === problem.rule && entry.file === problem.file && problem.text.includes(entry.match),
    )
    if (index < 0) return true
    hit.add(index)
    return false
  })
  const unused = allowlist.filter((_, index) => !hit.has(index))
  return { left, unused }
}

export function run(rootDir = root) {
  const tokens = JSON.parse(
    readFileSync(createRequire(join(rootDir, 'package.json')).resolve('@katana-ui/tokens/tokens.json'), 'utf8'),
  )
  const allowlist = JSON.parse(readFileSync(join(rootDir, 'scripts/typography-allowlist.json'), 'utf8')).allow
  const scale = spacingScale(tokens)
  const rel = (path) => relative(rootDir, path).split(sep).join('/')
  const cssFiles = walk(join(rootDir, 'src'), (name) => name.endsWith('.css') && name !== 'tokens.css')
  const tsxFiles = walk(join(rootDir, 'src'), (name) => name.endsWith('.tsx') && !name.endsWith('.test.tsx'))
  const codeFiles = walk(
    join(rootDir, 'src'),
    (name) => /\.(?:css|tsx?)$/.test(name) && !/\.test\.tsx?$/.test(name) && name !== 'tokens.css',
  )

  const problems = []
  for (const path of cssFiles) {
    const file = rel(path)
    const css = readFileSync(path, 'utf8')
    for (const problem of checkCss(css, scale)) problems.push({ ...problem, file })
    for (const problem of checkTextRefs(css, tokens.type.scale.tokens))
      problems.push({ ...problem, file, rule: 'text-tier' })
  }
  for (const path of tsxFiles) {
    const file = rel(path)
    const source = readFileSync(path, 'utf8')
    for (const problem of checkTsx(source, scale)) problems.push({ ...problem, file })
  }
  const usages = []
  for (const path of codeFiles) {
    const file = rel(path)
    readFileSync(path, 'utf8')
      .split('\n')
      .forEach((raw, index) => {
        for (const match of raw.matchAll(/--font-([a-z][a-z0-9-]*)/g))
          usages.push({ file, name: match[1], line: index + 1 })
      })
  }
  // 包的 exports 没开放 package.json：从入口 lib/index.js 往上两级到包根。
  const packageSrc = join(
    dirname(dirname(createRequire(join(rootDir, 'package.json')).resolve('@katana-ui/react'))),
    'src',
  )
  const usedByPackage = new Set()
  for (const path of walk(packageSrc, (name) => /\.(?:css|tsx?)$/.test(name) && !/\.test\.tsx?$/.test(name)))
    for (const match of readFileSync(path, 'utf8').matchAll(/--font-([a-z][a-z0-9-]*)/g)) usedByPackage.add(match[1])
  for (const problem of checkFamilies(tokens.type.families, usages, usedByPackage))
    problems.push({ rule: 'font-role', ...problem })

  const { left, unused } = applyAllowlist(problems, allowlist)
  const lines = left.map((p) => `${p.file}${p.line ? `:${p.line}` : ''}  [${p.rule}]  ${p.text}\n    ${p.hint}`)
  for (const entry of unused)
    lines.push(
      `scripts/typography-allowlist.json  [清单过期]  ${entry.file}：${entry.match}\n    这条例外没有对上任何一处，删掉`,
    )
  return lines
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = run()
  if (problems.length > 0) {
    console.error(
      `${problems.join('\n')}\n\n排版检查没过：${problems.length} 处（规则与例外见 docs/design/typography.md、scripts/typography-allowlist.json）`,
    )
    process.exit(1)
  }
  console.log('排版检查通过')
}

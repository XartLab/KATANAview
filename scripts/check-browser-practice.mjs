// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器测试的写法检查（pnpm lint:browser-practice）：静态扫 e2e/ 与 packages/chart/e2e/，找三类会让测试时好时坏的写法：
//   - fixed-wait：waitForTimeout 固定等待（慢机器上漏判、快机器上白等）；
//   - one-shot-read：expect(await x.isVisible() / textContent() / evaluate() …) 一次性读值，不重试，读到过渡态就误报；
//   - brittle-locator：:nth-child、xpath= 这类按结构位置定位；
// 另外查 screenshot-baseline（toHaveScreenshot / toMatchSnapshot：不比截图基线，用户 2026-10-28 定）与写错的例外注释 allow-invalid。
//
// 规则与检测代码照搬自 XartLab/design-pipeline 的 skill/tools/browser-practice/lint.cjs（MIT，提交 688ff010，2026-11-09；
// 2026-11-14 读自 origin/main 8ef2d45d），改成 ESM 与本仓库格式，逻辑不变。上游规则思路取自 currents-dev/playwright-best-practices-skill（MIT）。
// 本仓库加的部分：已有的违规按「文件 × 规则」记个数在 scripts/browser-practice-known.json，只许减不许增（同依赖方向的
// .dependency-cruiser-known-violations.json）。新写的测试不许再有；改好了旧的，个数变少也要跑一次 --update 把记录降下来，免得以后又长回去。
//
// 确需保留的写法：同一行或上一行写 `// browser-practice-allow <规则 id>: <理由>`，理由必填。
// 用法：node scripts/check-browser-practice.mjs [--update] [--json]

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const RULES = {
  'fixed-wait':
    '固定时长等待（waitForTimeout）会在慢机器上漏判、在快机器上白等；改为等待具体条件（可重试断言、waitForFunction、waitForResponse）。',
  'one-shot-read':
    '把一次性读到的状态放进 expect(...)（isVisible/textContent/getAttribute/inputValue/count/evaluate 等）不会重试，读到过渡态就误报；改用 await expect(locator).toXxx() 或 expect.poll()。',
  'brittle-locator':
    '按结构位置或 XPath 定位（nth-child、nth-of-type、xpath、// 开头）在布局改动时失效；改用 getByRole / getByLabel / getByText / getByTestId。',
  'screenshot-baseline':
    '截图基线断言（toHaveScreenshot / toMatchSnapshot）：本仓库不比截图基线，画布用像素断言（用户 2026-10-28 定）。',
}

const ONE_SHOT =
  /\bexpect\(\s*await\s+[^;]{0,300}?\.(isVisible|isHidden|isEnabled|isDisabled|isChecked|isEditable|textContent|innerText|innerHTML|inputValue|getAttribute|count|evaluate|evaluateAll|\$eval|\$\$eval)\s*\(/g
const FIXED_WAIT = /\.waitForTimeout\s*\(/g
const LOCATOR_CALL = /\.(?:locator|\$|\$\$|waitForSelector|click|fill)\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g
const BASELINE = /\.(toHaveScreenshot|toMatchSnapshot)\s*\(/g
const ALLOW = /browser-practice-allow\s+([a-z-]+)\s*:\s*(\S.*)$/

const isBrittleSelector = (selector) =>
  /:nth-(child|of-type|last-child)\b/.test(selector) || /^\s*xpath=/.test(selector) || /^\s*\/\//.test(selector)

/** 把注释换成空格（保留换行，行号不变）；keepStrings 为 false 时字符串内容也换成空格，只留引号。 */
function mask(source, keepStrings) {
  let out = ''
  let i = 0
  const blank = (text) => text.replace(/[^\n]/g, ' ')
  while (i < source.length) {
    const two = source.slice(i, i + 2)
    if (two === '//') {
      const end = source.indexOf('\n', i)
      const stop = end < 0 ? source.length : end
      out += blank(source.slice(i, stop))
      i = stop
    } else if (two === '/*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end < 0 ? source.length : end + 2
      out += blank(source.slice(i, stop))
      i = stop
    } else if (source[i] === '"' || source[i] === "'" || source[i] === '`') {
      const quote = source[i]
      let j = i + 1
      while (j < source.length && source[j] !== quote && (quote === '`' || source[j] !== '\n'))
        j += source[j] === '\\' ? 2 : 1
      const body = source.slice(i + 1, j)
      out += quote + (keepStrings ? body : blank(body)) + (source[j] === quote ? quote : '')
      i = j + 1
    } else {
      out += source[i]
      i += 1
    }
  }
  return out.slice(0, source.length)
}

/** 一份源码里的违规：[{ rule, line, text }]，跨行的表达式取起始行。截图基线一律查。 */
export function lintSource(source) {
  const lines = source.split(/\r?\n/)
  const noStrings = mask(source, false)
  const withStrings = mask(source, true)
  const allowed = (index, rule) => {
    for (const probe of [index, index - 1]) {
      const match = probe >= 0 && lines[probe].match(ALLOW)
      if (match && match[1] === rule) return true
    }
    return false
  }
  const lineOf = (text, offset) => text.slice(0, offset).split('\n').length - 1
  const findings = []
  const scan = (text, pattern, rule, accept = () => true) => {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(text))) {
      if (!accept(match)) continue
      const index = lineOf(text, match.index)
      if (!allowed(index, rule))
        findings.push({ rule, line: index + 1, text: (lines[index] ?? '').trim().slice(0, 160) })
    }
  }
  scan(noStrings, FIXED_WAIT, 'fixed-wait')
  scan(noStrings, ONE_SHOT, 'one-shot-read')
  scan(withStrings, LOCATOR_CALL, 'brittle-locator', (match) => isBrittleSelector(match[2]))
  scan(noStrings, BASELINE, 'screenshot-baseline')
  // 缺理由或未知规则的例外注释本身算违规，免得用空注释绕过。
  lines.forEach((line, index) => {
    const marker = line.match(/browser-practice-allow\s+([^\s:]*)\s*:?\s*(.*)$/)
    if (!marker) return
    if (!RULES[marker[1]])
      findings.push({ rule: 'allow-invalid', line: index + 1, text: `未知规则 ${marker[1] || '(空)'}` })
    else if (!/\S/.test(marker[2]))
      findings.push({ rule: 'allow-invalid', line: index + 1, text: `allow ${marker[1]} 缺理由` })
  })
  return findings.sort((x, y) => x.line - y.line)
}

/** 记个数、允许按旧账保留的规则；截图基线与写错的例外注释一条都不许有。 */
const COUNTED = new Set(['fixed-wait', 'one-shot-read', 'brittle-locator'])

/** 按「文件 × 规则」数个数（只数 COUNTED 的规则）。 */
export function countFindings(findings) {
  const counts = {}
  for (const { file, rule } of findings) {
    if (!COUNTED.has(rule)) continue
    counts[file] ??= {}
    counts[file][rule] = (counts[file][rule] ?? 0) + 1
  }
  return counts
}

/**
 * 跟旧账比：grown 是比记录多的（新写的违规），shrunk 是比记录少的（改好了，要 --update 降记录）。
 * @returns {{ grown: { file: string, rule: string, known: number, now: number }[], shrunk: { file: string, rule: string, known: number, now: number }[] }}
 */
export function compareCounts(known, now) {
  const grown = []
  const shrunk = []
  const files = new Set([...Object.keys(known), ...Object.keys(now)])
  for (const file of [...files].sort()) {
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
const TARGETS = ['e2e', 'packages/chart/e2e']
const KNOWN = join(ROOT, 'scripts/browser-practice-known.json')
const SOURCE_EXT = /\.(cjs|mjs|js|ts)$/
const SKIP_DIR = new Set(['node_modules', 'test-results', 'playwright-report', 'fixtures'])

function collectFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIR.has(entry.name)) out.push(...collectFiles(path))
    } else if (SOURCE_EXT.test(entry.name)) out.push(path)
  }
  return out
}

function main(argv) {
  const findings = []
  for (const target of TARGETS) {
    const dir = join(ROOT, target)
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue
    for (const path of collectFiles(dir)) {
      const file = relative(ROOT, path).replaceAll('\\', '/')
      for (const finding of lintSource(readFileSync(path, 'utf8'))) findings.push({ file, ...finding })
    }
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ findings }))
    return 0
  }
  const hard = findings.filter((finding) => !COUNTED.has(finding.rule))
  const now = countFindings(findings)
  const known = JSON.parse(readFileSync(KNOWN, 'utf8'))
  const { grown, shrunk } = compareCounts(known, now)
  const lineOf = (finding) => `  ${finding.file}:${finding.line} [${finding.rule}] ${finding.text}`

  if (argv.includes('--update')) {
    if (grown.length > 0 || hard.length > 0) {
      console.error('有新增的违规，不能用 --update 记进旧账；先改掉：')
      for (const g of grown) console.error(`  ${g.file} [${g.rule}] ${g.known} → ${g.now}`)
      for (const finding of hard) console.error(lineOf(finding))
      return 1
    }
    writeFileSync(KNOWN, `${JSON.stringify(now, null, 2)}\n`)
    console.log(`已把旧账降到现在的个数（${shrunk.length} 处变少）。`)
    return 0
  }

  let failed = false
  if (hard.length > 0) {
    failed = true
    console.error('不许有的写法（截图基线、写错的例外注释）：')
    for (const finding of hard) console.error(`${lineOf(finding)}\n    ${RULES[finding.rule] ?? ''}`)
  }
  if (grown.length > 0) {
    failed = true
    console.error('新增的会让测试时好时坏的写法（个数比 scripts/browser-practice-known.json 里记的多）：')
    for (const g of grown) {
      console.error(`  ${g.file} [${g.rule}] 记录 ${g.known}，现在 ${g.now}：${RULES[g.rule]}`)
      for (const finding of findings.filter((f) => f.file === g.file && f.rule === g.rule))
        console.error(`  ${lineOf(finding)}`)
    }
    console.error('确需保留时在同一行或上一行写 // browser-practice-allow <规则 id>: <理由>。')
  }
  if (shrunk.length > 0) {
    failed = true
    console.error(
      '改好了旧账里的写法，个数变少了：跑 node scripts/check-browser-practice.mjs --update 把记录降下来，一起提交。',
    )
    for (const s of shrunk) console.error(`  ${s.file} [${s.rule}] ${s.known} → ${s.now}`)
  }
  if (failed) return 1
  const total = Object.values(now).reduce((sum, rules) => sum + Object.values(rules).reduce((a, b) => a + b, 0), 0)
  console.log(`浏览器测试写法检查通过（旧账还剩 ${total} 处，只许减不许增）`)
  return 0
}

// 只在直接运行时跑（单测只引函数）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2))

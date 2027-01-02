// SPDX-License-Identifier: AGPL-3.0-only
// 设计系统与排版静态检查（`pnpm lint:design`，集成进 `pnpm lint:structure`）。
// 规则源头：XartLab/design-pipeline（design-lint.cjs、cjk-typography.md、worst-case-content.md）与 @katana-ui/tokens：
//   1. undefined-token：src/**/*.css 里的 var(--xxx) 必须定义在 @katana-ui/tokens、@katana-ui/react、应用 CSS、应用源码或运行期注入变量里。
//   2. raw-white-alpha：禁止裸写 rgba(255, 255, 255, ...) / rgb(255 255 255 / ...)（Paper 浅色主题下会隐形），改用 var(--alpha-white-*) 或 color-mix(in srgb, var(--ink-100) ..., transparent)。
//   3. raw-color：除 mask-image、data:image 与 scripts/design-lint-allowlist.json 明列例外外，禁止裸写 #hex 或 rgba()/rgb() 颜色，改用语义 token。
//   4. cjk-word-break：禁止 word-break: break-all（会切断英文与数字；改用 overflow-wrap: anywhere; word-break: normal;）。
//   5. ellipsis-incomplete：声明 text-overflow: ellipsis 且未用 -webkit-line-clamp 的规则块必须补全 white-space。
//   6. transition-all：禁止 transition: all（改写具体属性列表，避免触发布局抖动）。
//   7. radius-token-fallback：禁止 var(--radius-*, Npx) 硬编码像素兜底（圆角 token 由 @katana-ui/tokens 保证，手写像素会与真实值漂移）。
//   9. pill-radius：按钮、标签、芯片不做胶囊（border-radius: var(--radius-pill) / 999px）。
//   8. transition-layout：禁止对布局几何属性（width/height/top/left/right/bottom/margin/padding）做 transition，优先改用 transform/opacity 走合成器。
// 例外写在 scripts/design-lint-allowlist.json，每条带理由；没对上任何一处（过期了）也算失败。
// 用法：node scripts/check-design-lint.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const RUNTIME_TOKENS = /^--(?:radix-|available-(?:width|height)$)/
const RAW_WHITE_ALPHA = /\brgba?\(\s*255\s*[,\s]\s*255\s*[,\s]\s*255\s*[,/]/
const RAW_HEX = /#[0-9a-fA-F]{3,8}\b/
const RAW_RGBA = /\brgba?\(\s*\d/
const MASK_PROP = /^(?:-webkit-)?mask(?:-image)?$/
const TRANSITION_ALL = /\ball\b/
const TRANSITION_LAYOUT =
  /(?<![A-Za-z0-9_-])(?:width|height|top|left|right|bottom|margin(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?|padding(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?)(?![A-Za-z0-9_-])/
const PILL_RADIUS = /var\(\s*--radius-pill\b|(?<![\d.])(?:999|9999)px/
const RADIUS_PX_FALLBACK = /var\(\s*--radius-[a-zA-Z0-9_-]+\s*,\s*[^)]*\d+(?:\.\d+)?px/

/** 去掉注释，换行保留（行号不变）。 */
export const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))

function walk(dir, test, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, test, out)
    else if (test(entry.name)) out.push(full)
  }
  return out
}

/** 提取 CSS 文本里定义的所有 --xxx 变量名。 */
export function extractDefinedTokens(css) {
  const names = new Set()
  const clean = stripComments(css)
  for (const match of clean.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) names.add(match[1])
  return names
}

/** 把 CSS 拆成逐条声明：{ prop, value, line }。 */
export function parseDeclarations(css) {
  const text = stripComments(css)
  const found = []
  let depth = 0
  let buffer = ''
  let line = 1
  let start = 1
  for (const char of text) {
    if (char === '\n') line++
    if (char === '{') {
      depth++
      buffer = ''
      start = line
    } else if (char === '}' || char === ';') {
      const colon = buffer.indexOf(':')
      if (colon > 0 && depth > 0) {
        const prop = buffer.slice(0, colon).trim().toLowerCase()
        if (/^--[a-zA-Z0-9_-]+$|^[a-z-]+$/.test(prop)) {
          found.push({
            prop,
            value: buffer.slice(colon + 1).trim(),
            line: start,
          })
        }
      }
      buffer = ''
      start = line
      if (char === '}' && depth > 0) depth--
    } else {
      if (buffer.trim() === '' && !/\s/.test(char)) start = line
      buffer += char
    }
  }
  return found
}

/** 检查 CSS 规则块里 text-overflow: ellipsis 是否缺少 white-space（多行 -webkit-line-clamp 除外）。 */
export function checkEllipsisBlocks(css) {
  const clean = stripComments(css)
  const problems = []
  const stack = []
  let buffer = ''
  let line = 1
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (ch === '\n') line++
    if (ch === '{') {
      stack.push({ selector: buffer.trim().replace(/\s+/g, ' '), line, start: i + 1 })
      buffer = ''
    } else if (ch === '}') {
      const block = stack.pop()
      if (block && !block.selector.startsWith('@')) {
        const body = clean.slice(block.start, i)
        if (
          /text-overflow\s*:\s*ellipsis\b/.test(body) &&
          !/white-space\s*:/.test(body) &&
          !/-webkit-line-clamp\s*:/.test(body)
        ) {
          problems.push({
            rule: 'ellipsis-incomplete',
            line: block.line,
            text: block.selector,
            hint: '声明 text-overflow: ellipsis 的规则块需补齐 white-space: nowrap（多行截断用 -webkit-line-clamp）',
          })
        }
      }
      buffer = ''
    } else {
      buffer += ch
    }
  }
  return problems
}

/** 查单份 CSS 文本，返回问题列表：{ rule, line, text, hint }。 */
export function checkCss(css, definedTokens = null) {
  const problems = []
  for (const { prop, value, line } of parseDeclarations(css)) {
    const text = `${prop}: ${value}`

    if (definedTokens) {
      for (const match of value.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
        const token = match[1]
        if (!definedTokens.has(token) && !RUNTIME_TOKENS.test(token)) {
          problems.push({
            rule: 'undefined-token',
            line,
            text: `${token} (${text})`,
            hint: `CSS 变量 ${token} 未在 @katana-ui/tokens、@katana-ui/react 或应用样式中定义`,
          })
        }
      }
    }

    if (RAW_WHITE_ALPHA.test(value) && !value.includes('data:image')) {
      problems.push({
        rule: 'raw-white-alpha',
        line,
        text,
        hint: '白色半透明请改用 var(--alpha-white-*) 或 color-mix(in srgb, var(--ink-100) <pct>%, transparent)，确保 Paper 浅色主题可见',
      })
    } else if (!MASK_PROP.test(prop) && !value.includes('data:image') && !value.includes('url(')) {
      if (RAW_HEX.test(value) || RAW_RGBA.test(value)) {
        problems.push({
          rule: 'raw-color',
          line,
          text,
          hint: '避免裸写十六进制或 rgb/rgba 颜色；改用语义 token（--bg-* / --ink-* / --signal-* / --shadow-* / color-mix）',
        })
      }
    }

    if (prop === 'word-break' && /\bbreak-all\b/.test(value)) {
      problems.push({
        rule: 'cjk-word-break',
        line,
        text,
        hint: 'CJK/混排文本禁用 word-break: break-all；改用 overflow-wrap: anywhere; word-break: normal;',
      })
    }

    if (prop === 'transition' && TRANSITION_ALL.test(value)) {
      problems.push({
        rule: 'transition-all',
        line,
        text,
        hint: '禁止 transition: all；请显式写出需要过渡的属性名',
      })
    } else if ((prop === 'transition' || prop === 'transition-property') && TRANSITION_LAYOUT.test(value)) {
      problems.push({
        rule: 'transition-layout',
        line,
        text,
        hint: '避免对布局属性（width/height/top/left/right/bottom/margin/padding）做 transition；改用 transform / opacity 走 GPU 合成器',
      })
    }

    if (/^border(?:-[a-z]+)*-radius$/.test(prop) && PILL_RADIUS.test(value)) {
      problems.push({
        rule: 'pill-radius',
        line,
        text,
        hint: '按钮、标签、芯片不做胶囊：用 var(--radius-control)（小标签 var(--radius-sm)）；圆点写 50%；进度条端头、色条这类进 scripts/design-lint-allowlist.json',
      })
    }

    if (RADIUS_PX_FALLBACK.test(value)) {
      problems.push({
        rule: 'radius-token-fallback',
        line,
        text,
        hint: '禁止为 --radius-* 变量写死像素兜底（如 var(--radius-sm, 6px)），直接使用 var(--radius-*)',
      })
    }
  }

  problems.push(...checkEllipsisBlocks(css))
  return problems
}

/** 例外清单：{ rule, file, match, reason }；未命中任何一条则视作过期并报错。 */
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

function collectDefinedTokens(rootDir) {
  const defined = new Set()
  const req = createRequire(join(rootDir, 'package.json'))

  for (const spec of ['@katana-ui/tokens/tokens.css', '@katana-ui/react/ui.css']) {
    try {
      const resolved = req.resolve(spec)
      if (spec.endsWith('tokens.css')) {
        for (const name of extractDefinedTokens(readFileSync(resolved, 'utf8'))) defined.add(name)
      } else {
        for (const file of walk(dirname(resolved), (name) => name.endsWith('.css'))) {
          for (const name of extractDefinedTokens(readFileSync(file, 'utf8'))) defined.add(name)
        }
      }
    } catch {
      // Package not installed in offline/isolated test root
    }
  }

  for (const file of walk(join(rootDir, 'src'), (name) => name.endsWith('.css'))) {
    for (const name of extractDefinedTokens(readFileSync(file, 'utf8'))) defined.add(name)
  }

  for (const file of walk(join(rootDir, 'src'), (name) => /\.tsx?$/.test(name))) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/['"](--[a-zA-Z0-9_-]+)['"]/g)) defined.add(match[1])
  }

  return defined
}

export function run(rootDir = root) {
  const allowlistPath = join(rootDir, 'scripts/design-lint-allowlist.json')
  const allowlist = existsSync(allowlistPath) ? JSON.parse(readFileSync(allowlistPath, 'utf8')).allow : []
  const definedTokens = collectDefinedTokens(rootDir)
  const rel = (file) => relative(rootDir, file).split(sep).join('/')
  const cssFiles = walk(join(rootDir, 'src'), (name) => name.endsWith('.css') && name !== 'tokens.css')

  const problems = []
  for (const file of cssFiles) {
    const name = rel(file)
    const css = readFileSync(file, 'utf8')
    for (const problem of checkCss(css, definedTokens)) problems.push({ ...problem, file: name })
  }

  const { left, unused } = applyAllowlist(problems, allowlist)
  for (const entry of unused) {
    left.push({
      rule: 'allowlist',
      file: 'scripts/design-lint-allowlist.json',
      text: `${entry.file} · ${entry.match}`,
      hint: '例外条目已没有对应违规，请从 scripts/design-lint-allowlist.json 删除',
    })
  }
  return left
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = run()
  if (problems.length > 0) {
    console.error(`设计系统静态检查发现 ${problems.length} 处违规（design-pipeline / KatanaUI token 规范）：`)
    for (const problem of problems) {
      const loc = problem.line ? `${problem.file}:${problem.line}` : problem.file
      console.error(`  ${loc}  [${problem.rule}]  ${problem.text}`)
      console.error(`    → ${problem.hint}`)
    }
    process.exit(1)
  }
  console.log('设计系统静态检查通过：无未定义 token、无裸白色半透明、无 CJK 断词与截断缺陷。')
}

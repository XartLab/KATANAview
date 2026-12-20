// SPDX-License-Identifier: AGPL-3.0-only
// 外形检查（`pnpm lint:structure`）：文字按钮不许做成胶囊（2026-12-20 用户定：「文字按钮不许做成胶囊，我觉得很关键」）。
//   CSS 里写全圆角（999px 以上、var(--radius-pill)）的规则，必须在规则块里带一行 `/* 全圆例外：原因 */`，
//   说明它不是文字按钮（角标、进度条、色带、指示点、只有图标的圆钮）；没带就失败。
//   文字按钮、选择芯片、分段切换用 var(--radius-control)，里面一层用 var(--radius-inner)。
//   同一条规则里 height 与 border-radius 都是 px，圆角不小于高度的一半（13px 圆角配 26px 高）也是胶囊，同样查。
//   组件里的 style 对象和 cssText 字符串里写 999px 以上的圆角同样查。50% 不查（只有圆形的东西才会写它）。
// 用法：node scripts/check-shape.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const PILL = /border-radius\s*:\s*(?:var\(\s*--radius-pill\s*\)|\d{3,}px\b)/
const HEIGHT = /(?:^|[\s;{])height\s*:\s*(\d+(?:\.\d+)?)px/
const RADIUS_PX = /border-radius\s*:\s*(\d+(?:\.\d+)?)px\s*(?:;|$)/
const EXEMPT = /\/\*\s*全圆例外[：:]\s*[^\s*]/
const TSX_EXEMPT = /(?:\/\/|\/\*)\s*全圆例外[：:]\s*[^\s*]/
const TSX_PILL = /borderRadius\s*:\s*(?:['"]?\d{3,}(?:px)?['"]?|['"]var\(--radius-pill\)['"])/

/** 圆角不小于高度一半的 px 写法（胶囊）。 */
const halfHeight = (body) => {
  const height = HEIGHT.exec(body)
  const radius = RADIUS_PX.exec(body)
  return height !== null && radius !== null && Number(radius[1]) * 2 >= Number(height[1]) && Number(radius[1]) >= 8
}

/** 找出 CSS 里全圆角却没写例外的规则：{ line, selector }。 */
export function checkCss(css) {
  const problems = []
  const stack = []
  let buffer = ''
  let blockStart = 0
  let line = 1
  for (let index = 0; index < css.length; index++) {
    const char = css[index]
    if (char === '\n') line++
    if (char === '/' && css[index + 1] === '*') {
      const end = css.indexOf('*/', index + 2)
      const stop = end === -1 ? css.length : end + 2
      buffer += css.slice(index, stop)
      for (const ch of css.slice(index, stop)) if (ch === '\n') line++
      index = stop - 1
      continue
    }
    if (char === '{') {
      stack.push({ selector: buffer.replace(/\/\*[\s\S]*?\*\//g, ' ').trim(), body: '', line })
      buffer = ''
      blockStart = index + 1
    } else if (char === '}') {
      const block = stack.pop()
      if (block && !block.selector.startsWith('@')) {
        const body = css.slice(blockStart, index)
        const plain = body.replace(/\/\*[\s\S]*?\*\//g, '')
        if ((PILL.test(plain) || halfHeight(plain)) && !EXEMPT.test(body))
          problems.push({ line: block.line, selector: block.selector.replace(/\s+/g, ' ') })
      }
      buffer = ''
      blockStart = index + 1
    } else buffer += char
  }
  return problems
}

/** 组件里的 style 对象、cssText 字符串写了全圆角（同一行没有例外说明）。 */
export function checkTsx(source) {
  return source
    .split('\n')
    .flatMap((text, index) => (TSX_PILL.test(text) && !TSX_EXEMPT.test(text) ? [{ line: index + 1 }] : []))
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') yield* walk(full)
    } else yield full
  }
}

export function run() {
  const found = []
  for (const file of walk(join(root, 'src'))) {
    const name = relative(root, file).split(sep).join('/')
    if (/\.test\.[tj]sx?$/.test(name)) continue
    if (name.endsWith('.css'))
      for (const problem of checkCss(readFileSync(file, 'utf8')))
        found.push(`${name}:${problem.line}  ${problem.selector}`)
    else if (/\.[tj]sx?$/.test(name))
      for (const problem of checkTsx(readFileSync(file, 'utf8')))
        found.push(`${name}:${problem.line}  style 里的全圆角`)
  }
  return found
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = run()
  if (problems.length > 0) {
    console.error(
      `外形检查没过：这些规则的圆角是全圆（或不小于高度的一半），文字按钮不许做成胶囊。\n${problems.map((item) => `  ${item}`).join('\n')}\n` +
        '文字按钮、芯片、分段切换改用 var(--radius-control)（里面一层 var(--radius-inner)）；\n' +
        '确实不是文字按钮的（角标、进度条、色带、指示点、只有图标的圆钮），在规则块里加一行 /* 全圆例外：原因 */。',
    )
    process.exit(1)
  }
  console.log('外形检查通过')
}

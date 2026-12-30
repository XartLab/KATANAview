// SPDX-License-Identifier: AGPL-3.0-only
// 样式失效范围检查：不许写「随便动一下就把整页样式重算一遍」的选择器，也不许默认吸附滚动。
//   来由（2026-12-30 实测，看盘页约 5000 个节点）：浏览器给所有 `:has()` 规则共用一份失效名单，节点一增删，从最外层往下按名单找要重算的元素。
//   名单里只要有一条末尾是 `> *` 或裸标签（span、svg、li），整棵树（或全页的同名标签）就都要重算：
//   鼠标进出一格、到一批数据、切一次页签，每次重算四五千个元素，一帧掉到几十到几百毫秒。
// 查三件事：
//   1. `:has()` 写在前面几段时，最后一段要有类名、id 或属性，不能只是 `*`、`:not(...)` 或标签名。
//      挂 `:has()` 的那一段也要有类名、id 或属性：浏览器从里往外认，`div:has(...)` 会让每一层 div 都把子孙翻一遍。
//   2. `:has()` 写在最后一段时，这一段自己也要有类名、id、属性或标签名；光一个 `:has(...)` 会让每个元素都去查一遍子孙。
//   3. `:hover`、`:focus-within`、`:focus-visible`、`:active` 写在前面几段时，最后一段不能是 `*` 或只有 `:not(...)`。
//   另查 `scroll-snap-type`：滚动吸附默认关（2026-12-30 用户定），规则块里写了 `/* 吸附例外：原因 */` 的才放行。
// 改法：给要改的元素一个类名，写在最后一段；或者把样式写在容器上（grid 撑满代替子元素的 flex: 1）。
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

const STATE = /:(?:hover|focus-within|focus-visible|active)(?![\w-])/
const SNAP = /(?:^|[\s;{])scroll-snap-type\s*:(?!\s*none)/
const SNAP_EXEMPT = /\/\*\s*吸附例外[：:]\s*[^\s*]/

/** 按最外层的分隔符切开，括号里的不动。 */
function splitTop(text: string, isBreak: (char: string) => boolean): string[] {
  const parts = ['']
  let depth = 0
  for (const char of text) {
    if (char === '(' || char === '[') depth++
    if (char === ')' || char === ']') depth--
    if (depth === 0 && isBreak(char)) parts.push('')
    else parts[parts.length - 1] += char
  }
  return parts.map((part) => part.trim()).filter(Boolean)
}
const alternatives = (selector: string) => splitTop(selector, (char) => char === ',')
const compounds = (selector: string) => splitTop(selector, (char) => /[\s>+~]/.test(char))

/** 把一段里的 `:名字(...)` 取出来：{ rest, calls: [{ name, inside }] }。 */
function takeCalls(compound: string): { rest: string; calls: { name: string; inside: string }[] } {
  const calls = []
  let rest = ''
  for (let index = 0; index < compound.length; index++) {
    const match = /^:([\w-]+)\(/.exec(compound.slice(index))
    if (!match) {
      rest += compound[index]
      continue
    }
    let depth = 1
    let end = index + match[0].length
    for (; end < compound.length && depth > 0; end++) {
      if (compound[end] === '(') depth++
      if (compound[end] === ')') depth--
    }
    calls.push({ name: match[1], inside: compound.slice(index + match[0].length, end - 1) })
    index = end - 1
  }
  return { rest, calls }
}

/** 这一段靠什么认元素：named（类名、id、属性、伪元素）、tag（只有标签名）、any（什么都没有）。 */
function kindOf(compound: string): string {
  const { rest, calls } = takeCalls(compound)
  if (/[.#[]|::/.test(rest)) return 'named'
  let best = /^[a-z]/i.test(rest) ? 'tag' : 'any'
  for (const { name, inside } of calls) {
    if (name !== 'is' && name !== 'where') continue
    const kinds = alternatives(inside).map((one) => kindOf(compounds(one).at(-1) ?? ''))
    if (kinds.every((kind) => kind === 'named')) return 'named'
    if (kinds.every((kind) => kind !== 'any')) best = 'tag'
  }
  return best
}

/** 一条（嵌套已展开的）选择器违反了哪一条；没有是 null。 */
function reasonOf(selector: string): string | null {
  const parts = compounds(selector)
  const subject = parts.at(-1) ?? ''
  const before = parts.slice(0, -1).join(' ')
  const kind = kindOf(subject)
  if (before.includes(':has(') && kind !== 'named') return ':has() 后面要落到类名、id 或属性上'
  if (parts.slice(0, -1).some((part) => part.includes(':has(') && kindOf(part) !== 'named'))
    return '前面几段里的 :has() 要挂在有类名、id 或属性的一段上'
  if (subject.includes(':has(') && kind === 'any') return ':has() 前面要有类名、id、属性或标签名'
  if (STATE.test(before) && kind === 'any') return '悬停、焦点后面不能落到 * 或 :not() 上'
  return null
}

/** 嵌套规则接上外层：有 & 的替换，没有的接在后面。 */
const nest = (parents: string[], own: string[]): string[] =>
  parents.length === 0
    ? own
    : own.flatMap((one) =>
        parents.map((parent) => (one.includes('&') ? one.replaceAll('&', parent) : `${parent} ${one}`)),
      )

/** 找出 CSS 里违规的规则：{ line, selector, reason }。 */
interface Problem {
  line: number
  selector: string
  reason: string
}
interface Block {
  selectors: string[]
  head: string
  start: number
  line: number
  keyframes: boolean
}
function checkCss(css: string): Problem[] {
  const problems: Problem[] = []
  const stack: Block[] = []
  let buffer = ''
  let line = 1
  for (let index = 0; index < css.length; index++) {
    const char = css[index]
    if (char === '\n') line++
    if (char === '/' && css[index + 1] === '*') {
      const end = css.indexOf('*/', index + 2)
      const stop = end === -1 ? css.length : end + 2
      for (const ch of css.slice(index, stop)) if (ch === '\n') line++
      index = stop - 1
      continue
    }
    if (char === '{') {
      const head = buffer.trim().replace(/\s+/g, ' ')
      const outer = stack.at(-1)
      const own = head.startsWith('@') ? (outer?.selectors ?? []) : nest(outer?.selectors ?? [], alternatives(head))
      const keyframes = head.startsWith('@keyframes') || outer?.keyframes === true
      stack.push({ selectors: own, head, start: index + 1, line, keyframes })
      if (!head.startsWith('@') && !keyframes)
        for (const selector of own) {
          const reason = reasonOf(selector)
          if (reason) problems.push({ line, selector, reason })
        }
      buffer = ''
    } else if (char === '}') {
      const block = stack.pop()
      if (block && !block.head.startsWith('@')) {
        const body = css.slice(block.start, index)
        if (!body.includes('{') && SNAP.test(body.replace(/\/\*[\s\S]*?\*\//g, '')) && !SNAP_EXEMPT.test(body))
          problems.push({ line: block.line, selector: block.head, reason: '滚动吸附默认关' })
      }
      buffer = ''
    } else if (char === ';') buffer = ''
    else buffer += char
  }
  return problems
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') yield* walk(full)
    } else if (entry.name.endsWith('.css')) yield full
  }
}

/** 查整个 src，返回「文件:行 选择器（原因）」。 */
function run(dir = join(root, 'src')) {
  return [...walk(dir)].flatMap((file) =>
    checkCss(readFileSync(file, 'utf8')).map(
      ({ line, selector, reason }) => `${relative(root, file).split(sep).join('/')}:${line} ${selector}（${reason}）`,
    ),
  )
}

const selectors = (css: string): string[] => checkCss(css).map((p) => p.selector)

describe('样式失效范围检查', () => {
  it('当前仓库通过', () => {
    expect(run()).toEqual([])
  })

  it(':has() 后面落到 *、:not() 或标签名上不过，落到类名、属性上过', () => {
    expect(selectors('.a:has(.b) > * { flex: 1; }')).toEqual(['.a:has(.b) > *'])
    expect(selectors('.a:has(.b) > span { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a:has(.b) :not(.c) { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a:has(.b) :is(.c, dd > *) { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a:has(.b) > .c, .a:has(.b) [data-x] { flex: 1; }')).toEqual([])
  })

  it('嵌套写法展开了再查', () => {
    expect(selectors('.t { & > .a:has(.b) { gap: 1px; & > div { flex: 1; } } }')).toEqual(['.t > .a:has(.b) > div'])
    expect(selectors('.t { & > .a:has(.b) { gap: 1px; & > .c { flex: 1; } } }')).toEqual([])
  })

  it('挂 :has() 的那一段自己要认得出元素', () => {
    expect(selectors(':has(> .b) { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a div:has(.b) .c { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a > div:has(> .b), .a:has(> * > .b) { flex: 1; }')).toEqual([])
  })

  it('悬停、焦点后面不能落到 * 或 :not() 上', () => {
    expect(selectors('.a:hover > :not(.b) { opacity: 0; }')).toHaveLength(1)
    expect(selectors('.a:not(:hover, :focus-within) > * { opacity: 0; }')).toHaveLength(1)
    expect(selectors('.a:hover > .b, .a:hover svg { opacity: 0; }')).toEqual([])
  })

  it('滚动吸附默认关：写了例外原因的才放行', () => {
    expect(selectors('.a { scroll-snap-type: y proximity; }')).toEqual(['.a'])
    expect(selectors('@media (width > 1px) { .a { scroll-snap-type: x mandatory; } }')).toEqual(['.a'])
    expect(selectors('.a { /* 吸附例外：用户在设置里打开了 */ scroll-snap-type: x mandatory; }')).toEqual([])
    expect(selectors('.a { scroll-snap-type: none; }')).toEqual([])
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
// 界面上等数据的地方不写「正在读取」这类字：画组件库的影子（Skeleton），字交给读屏。
// node scripts/check-loading-text.mjs        检出，有就退出 1
// node scripts/check-loading-text.mjs --fix  就地改成 <Skeleton shape="inline" label={…} />
// 不管：带数字的进度（「正在取 3/10」）、按钮里的字、属性里的字（读屏名、提示）、测试与故事页。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'vite-plus'

const WAITING = /^(?:正在(?:加载|读取|取|载入)|加载中|读取中|取数中|载入中)[^，。；：]*…?$/
const IN_CONTROL = /^(?:button|option|title|Button|IconButton|Trans)$/

// 影子长什么样只在组件库里改；这里改它的零件，就会又变成「每页一个样」。外框的位置和留白可以改。
const RESTYLED = /\.k-loading-(?:line|area|caption|figure|card|inline|draw|dot)\b/

export const findRestyled = (css) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, (text) => text.replace(/[^\n]/g, ' '))
    .split('\n')
    .flatMap((text, i) => (RESTYLED.test(text) ? [i + 1] : []))

function files(dir, kind = /(?<!\.test|\.stories)\.tsx$/) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path, kind)
    return entry.name.endsWith('.tsx') && !/\.(?:test|stories)\.tsx$/.test(entry.name) ? [path] : []
  })
}

/** 这段字直接画在界面上时，交回它外面那层元素的名字；是属性、参数、变量就交回 null。trail 是一路的父节点。 */
function shownIn(node, trail) {
  let from = node
  for (let i = trail.length - 1; i >= 0; i--) {
    const at = trail[i]
    if (at.type === 'ConditionalExpression' && at.test !== from) from = at
    else if (at.type === 'LogicalExpression' && at.right === from) from = at
    else if (at.type === 'ParenthesizedExpression') from = at
    else if (at.type === 'JSXExpressionContainer') {
      const outer = trail[i - 1]
      if (outer?.type === 'JSXFragment') return ''
      return outer?.type === 'JSXElement' ? (outer.openingElement.name.name ?? '') : null
    } else return null
  }
  return null
}

/** 单独放在大括号里的，连大括号一起换掉。 */
const place = (node, outer) => {
  const { start, end } = outer.type === 'JSXExpressionContainer' ? outer : node
  return { start, end }
}

function parse(source, name) {
  const { program, errors } = parseSync(name, source)
  if (errors.length > 0) throw new Error(`${name} 解析不了：${errors[0].message}`)
  return program
}

export function findLoadingText(source, name = 'file.tsx') {
  const program = parse(source, name)
  const found = []
  const trail = []
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node || typeof node !== 'object') return
    if (typeof node.type !== 'string') return
    const text = node.type === 'TaggedTemplateExpression' && node.tag.name === 't' && node.quasi.quasis
    if (text && text.length === 1 && WAITING.test(text[0].value.cooked)) {
      const tag = shownIn(node, trail)
      if (tag !== null && !IN_CONTROL.test(tag))
        found.push({
          ...place(node, trail.at(-1)),
          call: source.slice(node.start, node.end),
          text: text[0].value.cooked,
          line: source.slice(0, node.start).split('\n').length,
        })
    }
    trail.push(node)
    for (const [key, value] of Object.entries(node)) if (key !== 'parent') visit(value)
    trail.pop()
  }
  visit(program)
  return { found, program }
}

export function fixLoadingText(source, name = 'file.tsx') {
  const { found, program } = findLoadingText(source, name)
  if (found.length === 0) return source
  let next = source
  for (const { start, end, call } of found.toReversed())
    next = `${next.slice(0, start)}<Skeleton shape="inline" label={${call}} />${next.slice(end)}`
  const imports = program.body.filter((item) => item.type === 'ImportDeclaration')
  const named = imports
    .filter((item) => item.source.value === '@katana-ui/react' && item.importKind !== 'type')
    .flatMap((item) => item.specifiers.filter((one) => one.type === 'ImportSpecifier'))
  if (named.some((one) => one.local.name === 'Skeleton')) return next
  const at = named[0]?.start ?? imports[0]?.start ?? 0
  const added = named[0] ? 'Skeleton, ' : "import { Skeleton } from '@katana-ui/react'\n"
  return `${next.slice(0, at)}${added}${next.slice(at)}`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '../..')
  const fix = process.argv.includes('--fix')
  let count = 0
  for (const file of files(join(root, 'src'))) {
    const source = readFileSync(file, 'utf8')
    const { found } = findLoadingText(source, file)
    count += found.length
    if (fix && found.length > 0) writeFileSync(file, fixLoadingText(source, file))
    else for (const item of found) console.error(`${relative(root, file)}:${item.line} 「${item.text}」写死在界面上`)
  }
  const restyled = files(join(root, 'src'), /\.css$/).flatMap((file) =>
    findRestyled(readFileSync(file, 'utf8')).map((line) => `${relative(root, file)}:${line}`),
  )
  if (restyled.length > 0) {
    console.error(`${restyled.join('\n')}\n这里改了组件库加载影子的零件。删掉，到 KatanaUI 的 theme/loading.css 里改。`)
    process.exitCode = 1
  }
  if (fix) console.log(`改了 ${count} 处`)
  else if (count > 0) {
    console.error(`${count} 处把等数据写成了字。跑 node scripts/check-loading-text.mjs --fix 自动改成影子。`)
    process.exit(1)
  } else console.log('等数据的地方都画影子，没有写死的字。')
}

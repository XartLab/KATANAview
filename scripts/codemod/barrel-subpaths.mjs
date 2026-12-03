// SPDX-License-Identifier: AGPL-3.0-only
// 「总出口拆成子路径」改写脚本的共用部分（#2233 的 wire、#2248 的市场包根出口）：
// 名字出自哪个模块，由总出口的 `export *` 链按文本解出来；把仓库里引总出口的 import / export-from 按名字所属模块拆成几行子路径。
// 为什么按文本：被拆的出口下的导出写法很规整（`export const|function|class|type`、`export { … }`、`export * from`）；
// TypeScript 7 没有可用的 JS 编译器 API，不为这一件事加解析器依赖。认不出的名字、看不懂的写法一律报错停下，不猜；
// 改完类型检查会再拦一道（名字不在那个模块里就编译不过）。
// 保留：`import type` 与值导入分开写；`type X`、`X as Y` 原样；引号与分号照原来的；同一文件里同一模块的名字合成一行。
// 不碰：`import * as x from <总出口>`（要整个出口的名字表）。幂等：改完再跑没有变化。
// 子路径 = `<总出口的包路径>/<模块>`，模块相对总出口所在目录、不带 .ts（如 `@katanaview/market/with-derivatives`、`@katanaview/market/wire/cn/pools`）。
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/

const DECLARATION =
  /^export (?:declare )?(?:async )?(?:const|let|var|function\*?|class|abstract class|type|interface|enum) ([\w$]+)/gm
const BRACE_EXPORT = /^export (type )?\{([\s\S]*?)\}(?:\s*from\s*'([^']+)')?/gm
const STAR_EXPORT = /^export \* from '([^']+)'/gm

/** 一份 `{ a, type B, c as d }` 的清单拆成 [{ text, name, exported }]，name 是源头里的名字，exported 是对外的名字。 */
export function parseSpecifiers(body, where) {
  if (/\/\/|\/\*/.test(body)) throw new Error(`${where}：导入清单里有注释，手工改`)
  return body
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((text) => {
      const match = /^(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(text)
      if (!match) throw new Error(`${where}：看不懂的导入项 ${JSON.stringify(text)}`)
      return { text, name: match[1], exported: match[2] ?? match[1], typeOnly: /^type\s/.test(text) }
    })
}

/** 相对导入的候选文件：写了 .ts 就是它自己，没写的试 `x.ts` 与 `x/index.ts`。 */
function candidates(path) {
  return path.endsWith('.ts') ? [path] : [`${path}.ts`, `${path}/index.ts`]
}

/**
 * 总出口 file（相对 read 的根目录）对外导出的名字 → 声明它的模块（相对根目录、不带 .ts，如 `cn/pools`）。
 * `export *` 与 `export { … } from './x'` 顺着往下找；从别的包转出的名字算转出它的那个文件。
 * read(path) 读不到时抛异常或返回 undefined。
 */
export function exportedNames(file, read, seen = new Set()) {
  if (seen.has(file)) throw new Error(`${file}：export * 成环`)
  const next = new Set(seen).add(file)
  const text = read(file)
  const module = file.replace(/\.ts$/, '')
  const names = new Map()
  const add = (name, owner, from) => {
    const known = names.get(name)
    if (known !== undefined && known !== owner) throw new Error(`${from}：名字 ${name} 同时来自 ${known} 与 ${owner}`)
    names.set(name, owner)
  }
  const upstreamOf = (target) => {
    const base = posix.normalize(posix.join(posix.dirname(file), target))
    for (const candidate of candidates(base)) {
      let readable = true
      try {
        readable = read(candidate) !== undefined
      } catch {
        readable = false
      }
      if (readable) return exportedNames(candidate, read, next)
    }
    throw new Error(`${file}：找不到 ${target}`)
  }
  for (const [, name] of text.matchAll(DECLARATION)) add(name, module, file)
  for (const [, , body, from] of text.matchAll(BRACE_EXPORT)) {
    const specs = parseSpecifiers(body, file)
    if (from !== undefined && from.startsWith('.')) {
      const upstream = upstreamOf(from)
      for (const { name, exported } of specs) {
        const owner = upstream.get(name)
        if (owner === undefined) throw new Error(`${file}：${from} 里没有导出 ${name}`)
        add(exported, owner, file)
      }
    } else for (const { exported } of specs) add(exported, module, file)
  }
  for (const [, from] of text.matchAll(STAR_EXPORT)) {
    if (!from.startsWith('.')) throw new Error(`${file}：export * from ${from}（只认相对路径）`)
    for (const [name, owner] of upstreamOf(from)) add(name, owner, file)
  }
  return names
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 改写一个文件的文本：barrel（如 `@katanaview/market`）的 import / export-from 按名字所属模块拆成几行。没有可改的就原样返回。
 * names 是 exportedNames 的结果。出错抛异常，信息里带 file。
 */
export function rewriteSource(text, names, barrel, file = '<文本>') {
  const statement = new RegExp(
    `^(import|export) (type )?\\{([^}]*)\\}\\s*from\\s*(['"])${escapeRegExp(barrel)}\\4(;?)`,
    'gm',
  )
  const statements = [...text.matchAll(statement)]
  if (statements.length === 0) return text
  // 键是「语句种类 + 类型/值 + 模块」：import type 与值导入分开，同一模块同一种的合成一行。
  const groups = new Map()
  for (const match of statements) {
    const [, keyword, typeKeyword, body, quote, semicolon] = match
    for (const spec of parseSpecifiers(body, file)) {
      const module = names.get(spec.name)
      if (module === undefined) throw new Error(`${file}：总出口里没有 ${spec.name}`)
      const key = `${keyword}|${typeKeyword ? 'type' : 'value'}|${module}`
      const group = groups.get(key) ?? { keyword, typeKeyword: typeKeyword ?? '', module, quote, semicolon, texts: [] }
      if (!group.texts.includes(spec.text)) group.texts.push(spec.text)
      groups.set(key, group)
    }
  }
  const lines = [...groups.values()].map(
    ({ keyword, typeKeyword, module, quote, semicolon, texts }) =>
      `${keyword} ${typeKeyword}{ ${texts.join(', ')} } from ${quote}${barrel}/${module}${quote}${semicolon}`,
  )
  // 第一条语句的位置放全部新行，其余原有的总出口语句连同行尾换行删掉。
  let output = ''
  let cursor = 0
  statements.forEach((match, index) => {
    output += text.slice(cursor, match.index)
    cursor = match.index + match[0].length
    if (index === 0) output += lines.join('\n')
    else if (text[cursor] === '\n') cursor += 1
  })
  return output + text.slice(cursor)
}

/** 工作区里的源码文件（含还没提交、没被 .gitignore 挡住的），相对仓库根。 */
export function sourceFiles(root) {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => SOURCE_FILE.test(file) && !file.endsWith('.d.ts') && !file.startsWith('scripts/codemod/'))
}

/** 改写（或只检查）工作区里所有引 barrel 的文件。返回 { changed, namespaced }。 */
export function rewriteRepo({ barrel, names, root, check }) {
  const changed = []
  const namespaced = []
  const namespaceImport = new RegExp(`^import \\* as [\\w$]+ from ['"]${escapeRegExp(barrel)}['"]`, 'm')
  for (const file of sourceFiles(root)) {
    let text
    try {
      text = readFileSync(join(root, file), 'utf8')
    } catch {
      continue
    }
    if (!text.includes(barrel)) continue
    if (namespaceImport.test(text)) namespaced.push(file)
    const next = rewriteSource(text, names, barrel, file)
    if (next === text) continue
    changed.push(file)
    if (!check) writeFileSync(join(root, file), next)
  }
  return { changed, namespaced }
}

/** 命令行的统一输出与退出码：--check 只列要改的文件，有就退出码 1，不写文件。 */
export function report({ changed, namespaced }, check) {
  for (const file of namespaced) console.log(`留着（整个出口的 import * ）：${file}`)
  console.log(`${check ? '要改' : '已改'} ${changed.length} 个文件`)
  if (check) for (const file of changed) console.log(`  ${file}`)
  else if (changed.length > 0) console.log('接着跑 pnpm exec vp check --fix 重排格式。')
  process.exit(check && changed.length > 0 ? 1 : 0)
}

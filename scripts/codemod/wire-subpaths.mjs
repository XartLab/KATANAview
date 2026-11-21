// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm codemod:wire-subpaths`（#2233）：把仓库里 `@katanaview/market/wire` 总出口的引入，改成按模块的子路径
// （`@katanaview/market/wire/dataset`、`.../cn/pools`……，跟 packages/market/src/wire/ 下的文件路径一一对应）。
// 为什么：总出口是几十个 `export *`，引了它的 294 个文件都算依赖 wire 下的每一个文件，改一个文件 `vitest related` 就挑出几乎所有单测（#2232 的表）；
// 并行的 PR 也更容易互相冲突。按模块引，依赖才只剩真正用到的那几个文件。依赖规则 `no-wire-barrel`（.dependency-cruiser.cjs）禁止再引总出口。
// 别的 PR 合进来以后又带来了总出口的引入：在合并后的分支上跑一遍这个命令，再 `pnpm exec vp check --fix`，冲突的 import 行就解了。
//
// 做法：名字出自哪个模块，由 wire/index.ts 的 `export *` 链按文本解出来（wire 下的导出写法很规整：
// `export const|function|class|type`、`export { … }`、`export * from`；TypeScript 7 没有可用的 JS 编译器 API，
// 不为这一件事加解析器依赖）。认不出的名字、看不懂的写法一律报错停下，不猜；改完类型检查会再拦一道（名字不在那个模块里就编译不过）。
// 保留：`import type` 与值导入分开写；`type X`、`X as Y` 原样；引号与分号照原来的；同一文件里同一模块的名字合成一行。
// 不碰：`import * as wire from …`（要整个出口的名字表，例如 src/connections/dataset-names.test.ts）。
// 幂等：改完再跑没有变化。
// 用法：node scripts/codemod/wire-subpaths.mjs [--check]   --check 只列要改的文件，有就退出码 1，不写文件
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const WIRE_DIR = join(ROOT, 'packages/market/src/wire')
const BARREL = '@katanaview/market/wire'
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

/**
 * wire 下某个文件对外导出的名字 → 声明它的模块（相对 wire 目录、不带 .ts，如 `cn/pools`）。
 * `export *` 与 `export { … } from './x.ts'` 顺着往下找；从别的包转出的名字（图表包的 Datafeed 类型）算转出它的那个文件。
 */
export function exportedNames(file, read = (path) => readFileSync(join(WIRE_DIR, path), 'utf8'), seen = new Set()) {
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
  const resolveRelative = (target) => posix.normalize(posix.join(posix.dirname(file), target))
  for (const [, name] of text.matchAll(DECLARATION)) add(name, module, file)
  for (const [, , body, from] of text.matchAll(BRACE_EXPORT)) {
    const specs = parseSpecifiers(body, file)
    if (from !== undefined && from.startsWith('.')) {
      const upstream = exportedNames(resolveRelative(from), read, next)
      for (const { name, exported } of specs) {
        const owner = upstream.get(name)
        if (owner === undefined) throw new Error(`${file}：${from} 里没有导出 ${name}`)
        add(exported, owner, file)
      }
    } else for (const { exported } of specs) add(exported, module, file)
  }
  for (const [, from] of text.matchAll(STAR_EXPORT)) {
    if (!from.startsWith('.')) throw new Error(`${file}：export * from ${from}（只认相对路径）`)
    for (const [name, owner] of exportedNames(resolveRelative(from), read, next)) add(name, owner, file)
  }
  return names
}

const STATEMENT = new RegExp(`^(import|export) (type )?\\{([^}]*)\\}\\s*from\\s*(['"])${BARREL}\\4(;?)`, 'gm')

/**
 * 改写一个文件的文本：总出口的 import / export-from 按名字所属模块拆成几行。没有可改的就原样返回。
 * names 是 exportedNames('index.ts') 的结果。出错抛异常，信息里带 file。
 */
export function rewriteSource(text, names, file = '<文本>') {
  const statements = [...text.matchAll(STATEMENT)]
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
      `${keyword} ${typeKeyword}{ ${texts.join(', ')} } from ${quote}${BARREL}/${module}${quote}${semicolon}`,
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
export function sourceFiles(root = ROOT) {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => SOURCE_FILE.test(file) && !file.endsWith('.d.ts') && !file.startsWith('scripts/codemod/'))
}

export function run({ check = false, root = ROOT } = {}) {
  const names = exportedNames('index.ts')
  const changed = []
  const namespaced = []
  for (const file of sourceFiles(root)) {
    let text
    try {
      text = readFileSync(join(root, file), 'utf8')
    } catch {
      continue
    }
    if (!text.includes(BARREL)) continue
    if (new RegExp(`^import \\* as [\\w$]+ from ['"]${BARREL}['"]`, 'm').test(text)) namespaced.push(file)
    const next = rewriteSource(text, names, file)
    if (next === text) continue
    changed.push(file)
    if (!check) writeFileSync(join(root, file), next)
  }
  return { changed, namespaced }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  const { changed, namespaced } = run({ check })
  for (const file of namespaced) console.log(`留着（整个出口的 import * ）：${file}`)
  console.log(`${check ? '要改' : '已改'} ${changed.length} 个文件`)
  if (check) for (const file of changed) console.log(`  ${file}`)
  else if (changed.length > 0) console.log('接着跑 pnpm exec vp check --fix 重排格式。')
  process.exit(check && changed.length > 0 ? 1 : 0)
}

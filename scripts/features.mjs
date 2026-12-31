// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseSync, Visitor } from 'vite-plus'
import { messages } from './decisions/existing.mjs'

// 功能表（docs/product/features.md）：一个功能一行，回答「我们有没有」。人只写功能名、界面上的字、代码、参照和限制，
// 状态与证据由这里算，关联的对照行一起随 PR 审查。
//   pnpm features            看算出来的和表里写的差在哪
//   pnpm features --fix      写回去
//   pnpm features --coverage talos 按参照行列出剩余能力，单列未绑定到功能表的行
//   pnpm features --suspects 对照表写着「没有」、界面上却有同样的字：多半是做了没改表

export const TABLE = 'docs/product/features.md'
const COLUMNS = ['功能', '状态', '界面上的字', '代码', '点过它的测试', '参照', '限制']
const PARITY = new Set(['有', '部分', '没有', '等后端', '不做'])

const split = (line) => line.split(/(?<!\\)\|/)
const cells = (line) =>
  split(line.trim())
    .slice(1, -1)
    .map((cell) => cell.trim())
const list = (cell) => (cell === '—' ? [] : cell.split('；').map((item) => item.trim().replace(/^`|`$/g, '')))

export function features(text) {
  const lines = text.split(/\r?\n/)
  const top = lines.findIndex((line) => line.startsWith('|'))
  if (cells(lines[top] ?? '').join() !== COLUMNS.join()) throw new Error(`${TABLE} 的表头要是：${COLUMNS.join('、')}`)
  return lines.flatMap((line, index) => {
    if (index < top + 2 || !line.startsWith('|')) return []
    const row = cells(line)
    if (row.length !== COLUMNS.length) throw new Error(`${TABLE} 第 ${index + 1} 行不是 ${COLUMNS.length} 列`)
    const [name, state, ui, code, proof, refs, limit] = row
    return { index, name, state, ui: list(ui), code: list(code), proof, refs: list(refs), limit }
  })
}

/** 对照表的行。钥匙是「文件 最细一级小节#编号」：各节各自从 1 编号，只写编号会认错行。重号的记 null。 */
export function parityRows(file, text) {
  const rows = new Map()
  let section = ''
  text.split('\n').forEach((line, index) => {
    section = line.match(/^#{2,3} (\d+(?:\.\d+)*)/)?.[1] ?? section
    const row = line.startsWith('| ') ? cells(line) : []
    if (row.length < 6 || !PARITY.has(row[3])) return
    const key = `${file} ${section}#${row[0]}`
    rows.set(key, rows.has(key) ? null : { index, name: row[2], state: row[3], ours: row[4] })
  })
  return rows
}

// 只认 test 的选项，标题、注释和测试体里提到的功能都不算操作证据。
export function featureTags(file, text) {
  const tags = new Set()
  if (!text.includes('@feature:')) return tags
  const { program, errors } = parseSync(file, text)
  if (errors.length) throw new Error(`${file}：${errors[0].message}`)
  new Visitor({
    CallExpression(node) {
      if (node.callee.name !== 'test' || node.arguments.length !== 3) return
      const options = node.arguments[1]
      if (options.type !== 'ObjectExpression') return
      const tag = options.properties.find((p) => !p.computed && (p.key?.name ?? p.key?.value) === 'tag')?.value
      for (const value of tag?.elements ?? [tag]) if (value?.type === 'Literal') tags.add(value.value)
    },
  }).visit(program)
  return tags
}

/** 有没有、点没点过：界面上的字还在不在，哪条浏览器测试用到了它，代码文件还在不在。 */
export function judge(item, facts) {
  // 字要出自这个功能自己的代码：别的面板碰巧有同样的字不算
  const gone = item.ui.filter((text) => !item.code.some((path) => facts.shown.get(text)?.has(path)))
  const proof = facts.tests.filter(({ tags }) => tags.has(`@feature:${item.name}`)).map(({ file }) => file)
  const onScreen = item.ui.length > 0 && !gone.length
  const state = onScreen
    ? proof.length
      ? item.limit === '—'
        ? '有'
        : '部分'
      : '有，没点过'
    : item.code.some((path) => facts.files.has(path))
      ? '没接界面'
      : '没有'
  return { state, proof, gone }
}
const PARITY_OF = { 有: '有', 部分: '部分', '有，没点过': '部分', 没接界面: '没有', 没有: '没有' }

function load(root) {
  const read = (path) => readFileSync(join(root, path), 'utf8')
  const ls = (...globs) =>
    execFileSync('git', ['-C', root, 'ls-files', ...globs], { encoding: 'utf8', maxBuffer: 1 << 26 })
      .split('\n')
      .filter(Boolean)
  const shown = ls('*/locales/zh-CN.po').flatMap((path) => messages(read(path)))
  const from = new Map()
  for (const { text, files } of shown)
    from.set(text, new Set([...(from.get(text) ?? []), ...files.map((file) => file.replace(/:\d+$/, ''))]))
  return {
    read,
    tables: ls('docs/parity/*.md').map((path) => ({ path, file: path.slice(12, -3), text: read(path) })),
    messages: shown,
    facts: {
      shown: from,
      files: new Set(ls()),
      tests: ls('e2e/*.spec.ts', 'e2e/**/*.spec.ts').map((file) => ({ file, tags: featureTags(file, read(file)) })),
    },
  }
}

// 一行参照只计一次。功能表可自动核对源码与操作入口，没关联的行沿用人工结论。
export function coverage(file, text, items, facts) {
  const rows = parityRows(file, text)
  if (!rows.size) throw new Error(`没有可统计的对照行：${file}`)
  const mapped = new Map()
  for (const item of items) {
    const refs = item.refs.filter((ref) => ref.startsWith(file + ' '))
    if (!refs.length) continue
    const { state, proof } = judge(item, facts)
    for (const ref of refs) {
      if (!rows.has(ref) || mapped.has(ref)) throw new Error(`功能表引用缺失或重复：${ref}`)
      mapped.set(ref, { name: item.name, state: PARITY_OF[state], proof })
    }
  }
  const counts = Object.fromEntries([...PARITY].map((state) => [state, 0]))
  const details = []
  for (const [ref, row] of rows) {
    if (!row) throw new Error(`对照表重号：${ref}`)
    const feature = mapped.get(ref)
    const state = feature?.state ?? row.state
    counts[state]++
    details.push({ ref, state, question: row.name, feature: feature?.name ?? null, tests: feature?.proof ?? [] })
  }
  return {
    file,
    total: rows.size,
    remaining: rows.size - counts['不做'] - counts['有'],
    counts,
    mapped: mapped.size,
    details,
  }
}

function sync(root, fix) {
  const { read, tables, facts } = load(root)
  const lines = read(TABLE).split('\n')
  const parity = new Map(tables.flatMap(({ file, text }) => [...parityRows(file, text)]))
  const edits = new Map(tables.map(({ file, text }) => [file, text.split('\n')]))
  const owner = new Map()
  const notes = []
  const problems = []
  for (const item of features(lines.join('\n'))) {
    const { state, proof, gone } = judge(item, facts)
    const shownProof = proof.map((file) => `\`${file}\``).join('；') || '—'
    if (state !== item.state) notes.push(`「${item.name}」${item.state} → ${state}`)
    if (shownProof !== item.proof) notes.push(`「${item.name}」测试证据 ${item.proof} → ${shownProof}`)
    for (const text of gone) problems.push(`「${item.name}」界面上已经没有「${text}」`)
    const parts = split(lines[item.index])
    parts[2] = ` ${state} `
    parts[5] = ` ${shownProof} `
    lines[item.index] = parts.join('|')
    for (const ref of item.refs) {
      const row = parity.get(ref)
      if (!row || owner.has(ref)) {
        problems.push(
          `「${item.name}」的参照 ${ref} ${row ? `已经归了「${owner.get(ref)}」` : row === null ? '重号' : '找不到'}`,
        )
        continue
      }
      owner.set(ref, item.name)
      const ours = `见[功能表](../product/features.md)「${item.name}」`
      if (row.state === PARITY_OF[state] && row.ours === ours) continue
      notes.push(`${ref} ${row.state} → ${PARITY_OF[state]}`)
      const target = edits.get(ref.split(' ')[0])
      const cols = split(target[row.index])
      cols[4] = ` ${PARITY_OF[state]} `
      cols[5] = ` ${ours} `
      target[row.index] = cols.join('|')
    }
  }
  if (problems.length)
    throw new Error([...problems, `请核对 ${TABLE} 的界面文字、代码路径和参照，再运行 pnpm features --fix`].join('\n'))
  if (!notes.length) return console.log('功能表和对照表一致')
  console.log(notes.join('\n'))
  if (!fix) throw new Error('请运行 pnpm features --fix，将功能表和关联对照行随 PR 提交。')
  writeFileSync(join(root, TABLE), lines.join('\n'))
  for (const { path, file } of tables) writeFileSync(join(root, path), edits.get(file).join('\n'))
}

/** 名字里去掉括号和标点，剩下的说法整段出现在界面文字里才算，两个字的词太常见不算。 */
export function suspects(rows, shown) {
  return rows.flatMap(({ ref, row }) => {
    const names = row.name
      .replace(/（.*?）|\(.*?\)/g, '')
      .split(/[、，,；;：:/·\s]+/)
      .filter((name) => /^\p{Script=Han}{3,8}$/u.test(name))
    const hit = shown.find((item) =>
      names.some((name) => item.text === name || (name.length > 3 && item.text.includes(name))),
    )
    return hit ? [{ ref, name: row.name, state: row.state, text: hit.text, file: hit.files[0] }] : []
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.includes('--coverage')) {
      const file = process.argv[process.argv.indexOf('--coverage') + 1]
      const { read, tables, facts } = load('.')
      const table = tables.find((t) => t.file === file)
      if (!table) throw new Error('请指定 docs/parity 下的对照表名，如 pnpm features --coverage talos')
      console.log(JSON.stringify(coverage(file, table.text, features(read(TABLE)), facts), null, 2))
    } else if (process.argv.includes('--suspects')) {
      const { tables, messages: shown } = load('.')
      const rows = tables
        .flatMap(({ file, text }) => [...parityRows(file, text)])
        .flatMap(([ref, row]) => (row?.state === '没有' ? [{ ref, row }] : []))
      const found = suspects(rows, shown)
      for (const item of found)
        console.log(`${item.ref} | ${item.name.slice(0, 40)} | 界面上有「${item.text.slice(0, 30)}」${item.file}`)
      console.log(`\n写着「没有」的 ${rows.length} 行里，${found.length} 行界面上有同样的字`)
    } else sync('.', process.argv.includes('--fix'))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

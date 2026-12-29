// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { readCurrent } from '../bump-katanaui.mjs'
import { common, routes } from './routes.mjs'

const directories = { '': 'docs/architecture/adr', c: 'packages/chart/docs/architecture/adr' }
const guides = ['docs/agents', 'docs/contributing', 'packages/chart/docs/contributing']
const plain = (s) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replaceAll('**', '')
const status = (s) =>
  plain(s)
    .match(/^(已采纳|试行|提议中|已废弃|(?:已)?被 \d{4} 取代)/)?.[1]
    ?.replace(/^已被/, '被')
const source = (file) => readFileSync(file, 'utf8')

function entry(file, prefix, text, errors) {
  const lines = text.split(/\r?\n/)
  const id = file.split('/').pop().slice(0, 4)
  const key = prefix + id
  const header =
    lines[2]
      ?.split('·')[0]
      .replace(/^\*\*状态：\*\*\s*/, '')
      .trim() ?? ''
  const state = status(header)
  const next = state?.match(/被 (\d{4}) 取代/)?.[1]
  if (
    !lines[0].startsWith(`# ${id} — `) ||
    !lines[2]?.startsWith('**状态：**') ||
    !state ||
    !text.includes('**来源：**')
  )
    errors.push(`${file} 标题、状态或来源格式不符`)

  // 旧文仍有历史价值。局部取代与整条失效必须分开，不能按时间直接覆盖。
  const notes = lines
    .slice(
      3,
      lines.findIndex((s) => s.startsWith('## ')),
    )
    .filter((s) => /^(?:\*\*被 .*取代的部分|\*\*修订|> \d{4}-.*(?:修订|训练场|内置一个))/.test(s))
  const amendments = [header, ...notes].flatMap((s) =>
    [...s.matchAll(/\[(\d{4})\]\((?:\.\/)?(\d{4}-[^)]+\.md)\)/g)].map(([, number, name]) => {
      if (!name.startsWith(number + '-')) errors.push(`${file} 修订编号与链接不一致`)
      return prefix + number
    }),
  )
  const scope = lines.findIndex((line) => /^## (?:不变量|验收)/.test(line))
  return {
    key,
    id,
    file,
    state,
    next: next && prefix + next,
    amendments,
    title: lines[0].slice(9),
    header: plain(header),
    notes: notes.map(plain),
    line: scope < 0 ? 3 : scope + 1,
  }
}

export function catalog(read = source, extra = []) {
  const errors = []
  const entries = new Map()
  for (const [prefix, dir] of Object.entries(directories)) {
    const index = read(`${dir}/README.md`)
    const rows = new Map()
    for (const line of index.split(/\r?\n/)) {
      const match = line.match(/^\| \[(\d{4})\]\((?:\.\/)?([^)]+)\) \| .+ \| ([^|]+) \|$/)
      if (!match) continue
      const [, id, name, field] = match
      if (rows.has(id)) errors.push(`${dir} 索引重复 ${id}`)
      rows.set(id, { name, state: status(field) })
    }
    const files = [...readdirSync(dir).map((n) => `${dir}/${n}`), ...extra.filter((p) => p.startsWith(dir + '/'))]
    for (const file of files) {
      if (!file.endsWith('.md') || file.endsWith('/README.md')) continue
      if (!/\/\d{4}-[a-z0-9-]+\.md$/.test(file)) {
        errors.push(`${file} 不符合 ADR 命名`)
        continue
      }
      const item = entry(file, prefix, read(file), errors)
      const row = rows.get(item.id)
      if (entries.has(item.key)) errors.push(`${file} 编号重复`)
      if (row?.state !== item.state || row?.name !== file.split('/').pop())
        errors.push(`${file} 和索引的状态或路径不一致`)
      entries.set(item.key, item)
      rows.delete(item.id)
    }
    for (const id of rows.keys()) errors.push(`${dir} 索引 ${id} 缺正文`)
  }
  const journeys = new Map()
  for (const [, key, title] of read('docs/product/journeys.md').matchAll(/^### (J\d+) (.+)$/gm)) {
    if (journeys.has(key)) errors.push('流程编号重复 ' + key)
    journeys.set(key, title)
  }
  const flows = new Set(routes.flatMap((r) => r.flows?.split(' ') ?? []))
  for (const id of flows) if (!journeys.has(id)) errors.push('没有对应产品流程 ' + id)
  for (const id of journeys.keys()) if (!flows.has(id)) errors.push('产品流程未关联开发入口 ' + id)
  const owners = new Set()
  for (const r of routes) {
    if (r.ids && !r.tests?.length && !r.probe) errors.push('决定缺少关联测试或人工复核依据 ' + r.ids)
    for (const name of r.owns?.split(' ') ?? []) {
      if (owners.has(name) || !r.ids || !existsSync(name)) errors.push('代码归属重复、缺失或没有 ADR ' + name)
      owners.add(name)
    }
  }
  const linked = new Set(routes.flatMap((r) => r.ids?.split(' ') ?? []))
  for (const id of linked) if (!entries.has(id)) errors.push(`${id} 路由没有对应 ADR`)
  for (const { key, file, amendments, state } of entries.values()) {
    if (!linked.has(key) && state !== '已废弃') errors.push(`${file} 未关联开发入口，更新 scripts/decisions/routes.mjs`)
    for (const other of amendments) if (!entries.has(other)) errors.push(`${file} 引用不存在的修订 ${other}`)
    const visited = new Set([key])
    let next = entries.get(key).next
    while (next) {
      if (visited.has(next) || !entries.has(next)) {
        errors.push(`${file} 取代关系循环或断开于 ${next}`)
        break
      }
      visited.add(next)
      next = entries.get(next).next
    }
  }
  const docs = new Set([...common, ...routes.flatMap((r) => r.docs ?? [])])
  for (const dir of guides) {
    for (const file of readdirSync(dir)) {
      const name = `${dir}/${file}`
      if (file.endsWith('.md') && !docs.has(name)) errors.push(`${name} 未关联开发入口`)
    }
  }
  for (const file of [...docs, ...new Set(routes.flatMap((r) => r.tests ?? []))]) {
    if (!existsSync(file)) errors.push(`开发规范或验证入口不存在 ${file}`)
  }
  const history = read('docs/decisions.md')
    .split(/\r?\n/)
    .flatMap((line, i) => (/^## \d{4}-\d{2}-\d{2}/.test(line) ? [{ line: i + 1, title: line.slice(3) }] : []))
    .sort((a, b) => b.title.slice(0, 10).localeCompare(a.title.slice(0, 10)))
  for (const needle of routes.flatMap((r) => r.decisions ?? [])) {
    if (!history.some((h) => h.title.includes(needle))) errors.push(`docs/decisions.md 找不到决定 ${needle}`)
  }
  const invariants = read('docs/agents/invariants.md')
    .split(/\r?\n/)
    .filter((s) => s.startsWith('- '))
  if (!invariants.length) errors.push('docs/agents/invariants.md 没有可读取的不变量')
  return { errors, entries, history, docs, invariants, journeys }
}

export function inspect(read = source, extra = []) {
  const { errors } = catalog(read, extra)
  if (read('CLAUDE.md').trim() !== '@AGENTS.md') errors.push('CLAUDE.md 应只导入 AGENTS.md，不能维护两份规则')
  try {
    const { ref, commit } = readCurrent({ pkg: read('package.json'), lock: read('pnpm-lock.yaml') })
    if (/^[0-9a-f]{7,40}$/i.test(ref) && !commit.startsWith(ref.toLowerCase()))
      errors.push('KatanaUI 提交和锁文件不一致')
  } catch (error) {
    errors.push(error.message)
  }
  if (existsSync('packages/ui/package.json')) errors.push('0049 已修订，组件库归 KatanaUI，不能重新引入 packages/ui')
  return errors
}

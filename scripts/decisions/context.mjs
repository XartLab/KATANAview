// SPDX-License-Identifier: AGPL-3.0-only
import { common, routes } from './routes.mjs'

const normalize = (p) => p.replaceAll('\\', '/').replace(/^\.\//, '')
const unique = (items) => [...new Set(items)]
const applies = (route, paths) => paths.some((p) => route.file.test(p))

export function affectedTests(files) {
  const paths = files.map(normalize).filter((p) => /^(?:src|packages)\/.*\.[cm]?[jt]sx?$/.test(p))
  return unique(routes.filter((r) => applies(r, paths)).flatMap((r) => r.tests ?? []))
}

function matches(repo, task, paths) {
  const selected = routes.filter((r) => r.task.test(task) || applies(r, paths))
  const ids = new Set(selected.flatMap((r) => r.ids?.split(' ') ?? []))
  for (const { key, file } of repo.entries.values()) if (paths.includes(file)) ids.add(key)
  // 票里直接点名 ADR 时也要找得到，不能把 issue #0016 当成决定。
  for (const [, domain, id] of task.matchAll(/(图表|应用|chart|app)?\s*ADR[ -]*(\d{4})\b/gi)) {
    ids.add((/图表|chart/i.test(domain) ? 'c' : '') + id)
  }
  for (const id of ids) {
    const item = repo.entries.get(id)
    if (item?.next) ids.add(item.next)
    for (const other of item?.amendments ?? []) ids.add(other)
  }
  return { selected, ids }
}

function describe(item) {
  const { key, id, file, line, state, next, title, notes, header } = item
  const label = (key.startsWith('c') ? '图表 ' : '应用 ') + id
  if (next) return `${label} → ${next.slice(-4)}（已取代，保留范围看 ${file}:3）`
  const revision = /修订|作废/.test(header) ? [header] : []
  const details = [...revision, ...notes].map((s) => s.split('。')[0])
  const suffix = details.length ? `\n  先看修订 ${details.join(' / ')}` : ''
  const status = state === '已采纳' ? '' : `【${state}，不能当作已采纳】`
  return `${label} ${status}${title}（${file}:${line}）${suffix}`
}

export function context(repo, task = '', files = []) {
  const paths = unique(files.map(normalize))
  const { selected, ids } = matches(repo, task, paths)
  const unknown = paths.filter((p) => !selected.some((r) => r.file.test(p)) && !common.includes(p))
  const result = [
    '开工与复核 · 先查原条及修订，已定不重问。范围冲突点名出处，未决取舍交人。',
    'AGENTS.md · docs/agents/invariants.md · docs/product/README.md · docs/agents/domain.md',
    '工作台不画假数据，面板修改经 controller.panelAction，下单只经网关与交易锁，Agent 建议有来源且经人工接受。阈值要有依据。',
    '通用规范见 docs/contributing/{code-style,workflow,testing,local-ci}.md。核对真实结果、失败与恢复，未验证单列。',
  ]
  if (!selected.length && !ids.size) result.push('未匹配专项规则，按领域文档核查任务、术语和边界。')
  if (unknown.length) result.push(`未匹配路径（需核对） ${unknown.join('、')}`)
  for (const r of selected) if (r.probe) result.push(`复核 · ${r.probe}`)
  for (const id of ids) {
    const item = repo.entries.get(id)
    if (item) result.push(describe(item))
    else result.push(`未找到 ADR ${id}，核对命名空间与原始决定。`)
  }
  if (ids.has('0042') || ids.has('0050')) result.push(...repo.reserved)
  const docs = unique(selected.flatMap((r) => r.docs ?? []))
  if (docs.length) result.push(`同读 · ${docs.join('、')}`)
  // 历史按主题给出入口，日期只用于呈现顺序，不能据此裁决冲突。
  const related = unique(
    selected.flatMap((r) => {
      const pinned = repo.history.filter((h) => r.decisions?.some((word) => h.title.includes(word)))
      const latest = repo.history.find((h) => r.task.test(h.title))
      return latest ? [...pinned, latest] : pinned
    }),
  )
  for (const h of related) result.push(`历史线索 · docs/decisions.md:${h.line} ${h.title}`)
  const tests = unique(selected.flatMap((r) => r.tests ?? []))
  if (tests.length) result.push(`关联单测（尚未运行） · ${tests.join(' ')}`)
  return result.join('\n')
}

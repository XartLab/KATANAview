// SPDX-License-Identifier: AGPL-3.0-only
import { common, routes } from './routes.mjs'

const normalize = (p) => p.replaceAll('\\', '/').replace(/^\.\//, '')
const unique = (items) => [...new Set(items)]
const owners = new Map(routes.flatMap((r) => (r.owns?.split(' ') ?? []).map((name) => [name, r])))
export const businessFile = (p) => /^(?:src|packages\/[^/]+\/src)\/.*\.(?:[cm]?[jt]sx?|css|rs)$/.test(p)

// 先按目录确定责任范围。新增面板、服务模块、包和应用层不能靠 .tsx 或文件名碰巧命中某条规则。
export function owner(p) {
  const key =
    p.match(/^(?:src\/panels|packages\/service\/src)\/[^/]+(?=\/)/)?.[0] ?? p.match(/^(?:src|packages)\/[^/]+/)?.[0]
  return owners.get(key)
}
const applies = (route, p) => owner(p) === route || route.file.test(p)

// 短词完全落在长词里才丢弃。另一次独立出现仍然算，重叠但不包含的不同意图也都保留。
function hints(text) {
  const words = routes.flatMap((route) =>
    [...text.matchAll(new RegExp(route.task.source, route.task.flags + 'g'))].map((m) => ({
      route,
      start: m.index,
      end: m.index + m[0].length,
    })),
  )
  words.sort((a, b) => a.start - b.start || b.end - a.end)
  const selected = new Set()
  let last
  for (const word of words) {
    if (last && word.end <= last.end && (word.start !== last.start || word.end !== last.end)) continue
    selected.add(word.route)
    last = word
  }
  return selected
}

function select(task, paths) {
  const direct = hints(task)
  // 来源只作匹配，不据原票中的路径读取文件。显式指到代码时即使没有业务术语也能定界。
  const mentioned = task.match(/\b(?:src|packages)\/[\w./-]+\.(?:[cm]?[jt]sx?|rs|css)\b/g) ?? []
  paths = [...paths, ...mentioned]
  for (const route of routes) if (paths.some((p) => applies(route, p))) direct.add(route)
  // 同一个用户流程的生产端和消费端一起查，不沿共享组件无限扩散到所有流程。
  const flows = new Set([...direct].flatMap((r) => r.flows?.split(' ') ?? []))
  for (const [, id] of task.matchAll(/\b(J\d+)\b/gi)) flows.add(id.toUpperCase())
  return routes.filter((r) => direct.has(r) || r.flows?.split(' ').some((id) => flows.has(id)))
}

export function affectedTests(files) {
  const paths = files.map(normalize).filter(businessFile)
  return unique(select('', paths).flatMap((r) => r.tests ?? []))
}

function matches(repo, task, paths) {
  const selected = select(task, paths)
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

// Product alignment starts from the official entry, before keyword matching
// against our code. This is guidance only: external text never runs commands.
export const referenceTask = (task) =>
  /功能树|子功能|(?:对齐|对标|参照|参考|对照)(?:.{0,24})(?:官网|产品|软件|https?:|[A-Z][A-Za-z][A-Za-z0-9.-]*)|(?:align|compare|benchmark|replicate)\b.{0,28}\b(?:product|platform|reference|website|https?|[A-Z][a-z]+)/i.test(
    task,
  )

export function referenceHints(task, tree) {
  if (!referenceTask(task)) return []
  const output = [
    '参考产品 · 先用已安装 Designer Pipeline，入口只给官网，保留产品、子功能、联动和来源。',
    'node "$DESIGN_PIPELINE_HOME/scripts/designer-pipeline.cjs" reference features --url "<官网入口>" --output .design-pipeline/reference-features --json',
    '读取 feature-tree.md 的节点 ID，再用 reference features --input .design-pipeline/reference-features/feature-tree.json --id "<节点>" --output .design-pipeline/reference-features/maps --json。',
    '用 capture-interaction.cjs --map <规则草稿> --isolate . 找候选，先核对已有工单和源码。未审规则、链接和候选不是验收。复用仓库程序化用例，分别跑 A 股与 Crypto 模拟数据及反例。',
  ]
  if (tree?.schema !== 'design-pipeline.feature-tree.v1' || !Array.isArray(tree.products)) return output
  let host
  try {
    host = new URL(tree.entry).hostname.replace(/^www\./, '')
  } catch {
    return output
  }
  const url = task.match(/https?:\/\/[^\s，。；]+/i)?.[0]
  const lower = task.toLowerCase()
  // A saved tree for another product must not silently supply candidates.
  if (url) {
    try {
      if (new URL(url).hostname.replace(/^www\./, '') !== host) return output
    } catch {
      return output
    }
  } else if (!lower.includes(host.split('.')[0].toLowerCase())) return output
  const terms = [...new Set(lower.match(/[a-z0-9]{3,}|[\p{Script=Han}]{2,}/gu) ?? [])].filter(
    (term) => !host.includes(term) && !/^(?:https|the|com|with|对齐|对标|参考|功能树|子功能)$/.test(term),
  )
  const ranking = tree.products
    .flatMap((product) => [product, ...(Array.isArray(product.sections) ? product.sections : [])])
    .filter(
      (node) =>
        typeof node.title === 'string' &&
        typeof node.id === 'string' &&
        /^[\p{L}\p{N}-]+(?:\/[\p{L}\p{N}-]+)*$/u.test(node.id),
    )
    .map((node) => ({
      node,
      hits: terms.filter((term) => node.title.toLowerCase().includes(term)).length,
    }))
    .filter(({ hits }) => hits)
    .sort((a, b) => b.hits - a.hits || a.node.id.localeCompare(b.node.id))
    .slice(0, 6)
  output.push(
    ranking.length
      ? '已读参考树节点（词面候选，尚未验证） · ' + ranking.map(({ node }) => node.id).join(' / ')
      : '已读参考树，当前术语未匹配：沿 feature-tree.md 分层选节点，不能把未匹配当作缺失。',
  )
  return output
}

export function context(repo, task = '', files = [], referenceTree) {
  const paths = unique(files.map(normalize))
  const { selected, ids } = matches(repo, task, paths)
  const unknown = paths.filter((p) =>
    businessFile(p) ? !owner(p) : !selected.some((r) => applies(r, p)) && !common.includes(p),
  )
  const result = [
    '开工与复核 · 先查原条及修订，已定不重问。范围冲突点名出处，未决取舍交人。',
    'AGENTS.md · docs/agents/invariants.md · docs/product/README.md · docs/agents/domain.md',
    ...repo.invariants.filter((s) => /不画假数据|controller\.panelAction|Agent 的输出|阈值/.test(s)),
    '通用规范见 docs/contributing/{code-style,workflow,testing,local-ci}.md。核对真实结果、失败与恢复，未验证单列。',
    ...referenceHints(task, referenceTree),
  ]
  if (!paths.length || !selected.some((r) => r.flows))
    result.push(
      '流程索引（按用户结果核对，非命中清单） · ' +
        [...repo.journeys].map(([id, title]) => id + ' ' + title).join(' / '),
    )
  if (!selected.length && !ids.size) result.push('未匹配专项规则，按领域文档核查任务、术语和边界。')
  if (unknown.length) result.push(`未匹配路径（需核对） ${JSON.stringify(unknown)}`)
  for (const r of selected) if (r.probe) result.push(`复核 · ${r.probe}`)
  for (const id of ids) {
    const item = repo.entries.get(id)
    if (item) result.push(describe(item))
    else result.push(`未找到 ADR ${id}，核对命名空间与原始决定。`)
  }
  const docs = unique(selected.flatMap((r) => r.docs ?? []))
  if (docs.length) result.push(`同读 · ${docs.join('、')}`)
  // 历史按主题给出入口，日期只用于呈现顺序，不能据此裁决冲突。
  const related = unique(
    selected.flatMap((r) => {
      const pinned = repo.history.filter((h) => r.decisions?.some((word) => h.title.includes(word)))
      const latest = repo.history.find((h) => hints(h.title).has(r))
      return latest ? [...pinned, latest] : pinned
    }),
  )
  for (const h of related) result.push(`历史线索 · docs/decisions.md:${h.line} ${h.title}`)
  const tests = unique(selected.flatMap((r) => r.tests ?? []))
  const manual = selected.filter((r) => r.ids && !r.tests?.length).map((r) => r.ids)
  if (manual.length) result.push('无专项单测，需按原条复核 · ' + manual.join(' / '))
  if (tests.length) result.push(`关联单测（尚未运行） · ${tests.join(' ')}`)
  return result.join('\n')
}

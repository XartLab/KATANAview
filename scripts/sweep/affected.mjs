// SPDX-License-Identifier: AGPL-3.0-only
// 改了这些文件要查哪些面板：沿引用关系往上找到画界面的组件，再看主线最近一次全量里哪些面板出现过这些组件和样式类。
import { buildImporters } from './source-index.mjs'

/** 这些一改，每个面板都可能变：检查本身、依赖、测试台。 */
const EVERYTHING =
  /^(package\.json|pnpm-lock\.yaml|e2e\/(sweep|harness|support\.ts|vite\.config\.ts)|scripts\/(panel-sweep\.mjs|sweep\/))/
const IRRELEVANT = /\.(md|test\.tsx?|spec\.ts|po)$|^(docs|design|contracts|factory|\.github|\.claude)\//

/** 改动文件 → 要看的组件名和样式类名。before 给出文件改之前的内容：删掉的样式规则只在那里有。碰到画界面的文件就停，不再往上走：再往上是装它的壳。 */
export function touched(changed, index, inventory, before = () => '') {
  const drawn = new Set(inventory.flatMap((row) => row.comps))
  const importers = buildImporters(index)
  const comps = new Set()
  const classes = new Set()
  const tools = new Set()
  let everything = false
  const queue = []
  for (const file of changed) {
    if (IRRELEVANT.test(file)) continue
    if (EVERYTHING.test(file)) everything = true
    else if (file.endsWith('.css'))
      for (const [, name] of `${index.files.get(file) ?? ''}\n${before(file)}`.matchAll(/\.(kc-[a-z0-9-]+)/g))
        classes.add(name)
    else if (index.files.has(file)) queue.push(file)
  }
  const seen = new Set(queue)
  while (queue.length) {
    const file = queue.shift()
    const names = (index.defines.get(file) ?? []).filter((name) => drawn.has(name))
    for (const name of names) comps.add(name)
    // 分析面板的工具编号写在定义里：id: 'cn-auction'。
    for (const [, id] of index.files.get(file).matchAll(/\bid: '([a-z][a-z0-9-]+)'/g)) tools.add(id)
    if (names.length) continue
    for (const next of importers.get(file) ?? [])
      if (!seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
  }
  return { comps, classes, tools, everything }
}

/**
 * 挑面板：每一步挑能盖住最多「还没查到的改动」的那个，直到盖完，再用剩下的名额补上其余受影响的。
 * affected 是全部受影响的，picked 是这次查的；两个数都要写在结果里。
 */
export function pickPanels(target, inventory, budget) {
  const rows = inventory.map((row) => {
    const hits = [
      ...row.comps.filter((name) => target.everything || target.comps.has(name)).map((name) => `c:${name}`),
      ...row.classes.filter((name) => target.everything || target.classes.has(name)).map((name) => `s:${name}`),
    ]
    if (target.tools.has(row.panel.split(':')[1])) hits.push(`t:${row.panel}`)
    return { panel: row.panel, hits }
  })
  const affected = rows.filter((row) => row.hits.length).sort((a, b) => (a.panel < b.panel ? -1 : 1))
  const left = new Set(affected.flatMap((row) => row.hits))
  const picked = []
  while (picked.length < budget && picked.length < affected.length) {
    const rest = affected.filter((row) => !picked.includes(row.panel))
    const score = (row) => row.hits.filter((hit) => left.has(hit)).length
    const best = rest.reduce((a, b) => (score(b) > score(a) ? b : a))
    picked.push(best.panel)
    for (const hit of best.hits) left.delete(hit)
  }
  return { affected: affected.map((row) => row.panel), picked, uncovered: left.size }
}

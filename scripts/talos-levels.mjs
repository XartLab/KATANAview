// SPDX-License-Identifier: AGPL-3.0-only
import { parityRows } from './features.mjs'

// 只读取本轮隔离工作台的 Playwright 结果。@feature 是定位索引，不能作为运行凭据。
export function talosLevels(parity, rules, report) {
  const active = new Map()
  for (const [key, item] of parityRows('talos', parity)) {
    const id = key.split('#')[1]
    if (!item || active.has(id)) throw Error('Talos 编号重复 ' + id)
    if (item.state !== '不做') active.set(id, item)
  }
  const rows = new Map()
  for (const line of rules.split('\n')) {
    const [, id, level, criterion] = line.split('|').map((s) => s.trim())
    if (!/^[A-Z]\d\d$/.test(id)) continue
    if (!active.has(id) || rows.has(id) || !/^L[0-3]$/.test(level) || !criterion) throw Error('Talos 验收行无效 ' + id)
    rows.set(id, { id, level, criterion })
  }
  if (rows.size !== active.size || !rows.size) throw Error('Talos 验收行与本轮范围不一致')
  function steps(list, spec, project) {
    for (const step of list ?? []) {
      if (step.error) continue
      const id = /^L4 ([A-Z]\d\d) /.exec(step.title)?.[1]
      if (id) {
        const row = rows.get(id)
        if (!row) throw Error('验收编号不在范围内 ' + id)
        row.level = 'L4'
        row.evidence = { file: spec.file, line: spec.line, project, scenario: spec.title, step: step.title }
      }
      steps(step.steps, spec, project)
    }
  }
  function visit(suites) {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests) {
          const result = test.results.at(-1)
          if (test.status === 'expected' && test.expectedStatus === 'passed' && result?.status === 'passed')
            steps(result.steps, spec, test.projectName)
        }
      }
      visit(suite.suites)
    }
  }
  if (!report.errors?.length) visit(report.suites)
  const details = [...rows.values()]
  return { total: rows.size, l4: details.filter((r) => r.level === 'L4').length, details }
}

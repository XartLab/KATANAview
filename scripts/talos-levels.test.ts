// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { talosLevels } from './talos-levels.mjs'

it('隔离验收只认正常通过用例内实际执行的步骤，跳过、预期失败和引用标签不算', () => {
  const parity = ['T01', 'T02', 'T03', 'T04']
    .map((id) => '| ' + id + ' | name | title | ' + (id === 'T04' ? '不做' : '部分') + ' | entry | issue |')
    .join('\n')
  const rules = ['T01', 'T02', 'T03'].map((id) => '| ' + id + ' | L3 | 业务判据 |').join('\n')
  const sample = (id: string, status: string, expectedStatus = 'passed') => ({
    title: '@feature:T02',
    tests: [
      {
        status: 'expected',
        expectedStatus,
        results: [{ status, steps: [{ title: '分组', steps: [{ title: 'L4 ' + id + ' 复核' }] }] }],
      },
    ],
  })
  const report = {
    suites: [
      { suites: [{ specs: [sample('T01', 'passed'), sample('T02', 'skipped'), sample('T03', 'failed', 'failed')] }] },
    ],
  }
  expect(talosLevels(parity, rules, report)).toMatchObject({
    total: 3,
    l4: 1,
    details: [
      { id: 'T01', level: 'L4' },
      { id: 'T02', level: 'L3' },
      { id: 'T03', level: 'L3' },
    ],
  })
  expect(talosLevels(parity, rules, { ...report, errors: ['infrastructure'] })).toMatchObject({ l4: 0 })
  expect(() => talosLevels(parity, rules.split('\n')[0], report)).toThrow()
})

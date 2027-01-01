// SPDX-License-Identifier: AGPL-3.0-only
// AI 写代码时的即时规则（`.omp/rules`）：omp 在写文件的那一刻匹配，命中就打断并给出正确做法。
// 这里查每条规则真能拦下坏例子、放过好例子；规则加了却没有例子也算红。
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'

const dir = new URL('../.omp/rules/', import.meta.url)
const EXAMPLES: Record<string, { bad: string[]; good: string[] }> = {
  'kv-use-library': {
    bad: ['<button type="button">', '<table>', '<input\n  value={a}'],
    good: ['<Button size="sm">', '<DataTable rows={rows} />'],
  },
  'kv-copy-no-source': {
    bad: ['t`照 TSP 的口径算`', 't`还没接（#407）`', 't`数据来自复盘吧`', "message: '还没接（#407）'"],
    good: ['t`盈亏按涨停价买入，未扣费`', '// 照 TSP 的口径（#407）'],
  },
  'kv-no-english-copy': { bad: ['msgstr "Not connected"'], good: ['msgstr ""', 'msgstr "K"'] },
  'kv-po-is-generated': { bad: ['msgstr "未连接"'], good: ['#: src/a.tsx:1'] },
  'kv-no-fake-data': { bad: ['const sampleBars = []'], good: ['const seed = Math.random()', 'sampleRows: 20'] },
  'kv-no-reduced-motion': {
    bad: ['@media (prefers-reduced-motion: reduce)'],
    good: ['@media (width < 600px)', '/* 不跟系统的 prefers-reduced-motion */'],
  },
}

const conditionsOf = (text: string) => {
  const block = /^condition:\n((?: {2}- .*\n)+)/m.exec(text)?.[1] ?? ''
  return [...block.matchAll(/^ {2}- '(.*)'$/gm)].map((m) => new RegExp(m[1].replaceAll("''", "'"), 'm'))
}

describe('AI 写代码时的即时规则', () => {
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3))

  it('每条规则都有例子', () => {
    expect(names.toSorted()).toEqual(Object.keys(EXAMPLES).toSorted())
  })

  it.each(names)('%s：拦坏的，放好的', (name) => {
    const conditions = conditionsOf(readFileSync(new URL(`${name}.md`, dir), 'utf8').replaceAll('\r\n', '\n'))
    expect(conditions.length).toBeGreaterThan(0)
    const hit = (text: string) => conditions.some((c) => c.test(text))
    expect(EXAMPLES[name].bad.filter((text) => !hit(text))).toEqual([])
    expect(EXAMPLES[name].good.filter(hit)).toEqual([])
  })
})

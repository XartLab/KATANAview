// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { ScriptVersion } from '../../../analysis/script/history'
import { bookRows, SHOWN_VERSIONS } from './book'

const code = (title: string, n = 0) => `//@version=6\nstrategy("${title}")\n// ${n}`
const file = (id: string, title = id) => ({ id, name: `文件 ${id}`, script: code(title), language: 'pine' as const })
const version = (script: string, at: number, text: string, why?: string): ScriptVersion => ({
  script,
  at,
  code: text,
  reason: 'save',
  why,
})
const none = new Map<string, ScriptVersion[]>()

describe('我的策略的名单', () => {
  it('在跑的排最前，其次最近改过的', () => {
    const versions = new Map([
      ['a', [version('a', 1, code('a'))]],
      ['b', [version('b', 5, code('b'))]],
    ])
    const rows = bookRows([file('a'), file('b'), file('c')], versions, [{ name: 'c', state: 'running' }])
    expect(rows.map((row) => row.file.id)).toEqual(['c', 'b', 'a'])
  })

  it('按脚本里写的名字认在跑的；停了的不算', () => {
    expect(bookRows([file('a', '双均线')], none, [{ name: '双均线', state: 'running' }])[0]?.live).toBeDefined()
    expect(bookRows([file('a', '双均线')], none, [{ name: '双均线', state: 'stopped' }])[0]?.live).toBeUndefined()
  })

  it('现在这版在最前，代码一样的只算一版，只叠最近几版', () => {
    const kept = [1, 2, 2, 3, 4, 5, 6, 0].map((n, i) => version('a', i, code('a', n)))
    const [row] = bookRows([file('a')], new Map([['a', kept]]), [])
    expect(row?.codes).toEqual([0, 6, 5, 4, 3].map((n) => code('a', n)))
    expect(row?.codes).toHaveLength(SHOWN_VERSIONS)
    expect(row?.edits).toBe(6)
  })

  it('写最近一次说了为什么的改动，后来没说的不盖掉它', () => {
    const kept = [version('a', 1, code('a', 1), '放慢'), version('a', 2, code('a', 2))]
    expect(bookRows([file('a')], new Map([['a', kept]]), [])[0]?.last?.why).toBe('放慢')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { compare, tally } from './check-browser-practice.mjs'

describe('tally', () => {
  it('按文件和规则数个数，路径统一成相对仓库根的正斜杠', () => {
    const root = resolve('repo')
    const file = join(root, 'e2e', 'a.spec.ts')
    expect(
      tally(
        [
          { file, rule: 'fixed-wait' },
          { file, rule: 'fixed-wait' },
          { file, rule: 'one-shot-read' },
        ],
        root,
      ),
    ).toEqual({ 'e2e/a.spec.ts': { 'fixed-wait': 2, 'one-shot-read': 1 } })
  })
})

describe('compare', () => {
  const baseline = { 'e2e/a.spec.ts': { 'fixed-wait': 2 } }

  it('个数不变不红', () => {
    expect(compare({ 'e2e/a.spec.ts': { 'fixed-wait': 2 } }, baseline)).toEqual({ worse: [], better: [] })
  })

  it('同一文件同一规则变多要红', () => {
    expect(compare({ 'e2e/a.spec.ts': { 'fixed-wait': 3 } }, baseline).worse).toEqual([
      { file: 'e2e/a.spec.ts', rule: 'fixed-wait', was: 2, now: 3 },
    ])
  })

  it('记录里没有的文件或规则出现就红', () => {
    expect(compare({ 'e2e/b.spec.ts': { 'fixed-wait': 1 } }, baseline).worse).toHaveLength(1)
    expect(compare({ 'e2e/a.spec.ts': { 'fixed-wait': 2, 'brittle-locator': 1 } }, baseline).worse).toHaveLength(1)
  })

  it('变少不红，但列出来提示收紧', () => {
    expect(compare({}, baseline)).toEqual({
      worse: [],
      better: [{ file: 'e2e/a.spec.ts', rule: 'fixed-wait', was: 2, now: 0 }],
    })
  })
})

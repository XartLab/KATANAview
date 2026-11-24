// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { applyEdits, diagnosticRange, lineColumn } from './editor-model'

describe('脚本编辑器的纯逻辑', () => {
  it('改名的替换套到文本上，没有替换原样返回', () => {
    expect(
      applyEdits('ab cd ab', [
        [0, 2, 'xyz'],
        [6, 8, 'xyz'],
      ]),
    ).toBe('xyz cd xyz')
    expect(applyEdits('ab', [])).toBe('ab')
  })

  it('偏移换成行列：第二行的第三个字符', () => {
    expect(lineColumn('ab\ncdef', 5)).toEqual({ line: 2, column: 3 })
    expect(lineColumn('ab', 99)).toEqual({ line: 1, column: 3 })
  })

  it('诊断的位置夹在文本长度里', () => {
    const range = { start: { line: 1, column: 3, offset: 2 }, end: { line: 1, column: 5, offset: 40 } }
    const diagnostic = { code: 'x', severity: 'error', category: 'syntax', message: 'm', range } as const
    expect(diagnosticRange('abcdef', diagnostic)).toEqual([2, 6])
  })
})

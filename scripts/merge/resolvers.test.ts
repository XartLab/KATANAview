// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { freeFragmentName, mergePo, resolveParityConflicts } from './resolvers.mjs'

const conflict = (ours: string[], theirs: string[]) =>
  ['<<<<<<< HEAD', ...ours, '=======', ...theirs, '>>>>>>> origin/main'].join('\n')

describe('freeFragmentName', () => {
  it('时间加一秒直到不撞', () => {
    const taken = new Set(['app-Added-20261027-235959.yaml', 'app-Added-20261028-000000.yaml'])
    expect(freeFragmentName('app-Added-20261027-235959.yaml', taken)).toBe('app-Added-20261028-000001.yaml')
  })
  it('不是 changie 的格式：加序号', () => {
    expect(freeFragmentName('note.yaml', new Set(['note.yaml', 'note-2.yaml']))).toBe('note-3.yaml')
  })
})

describe('mergePo', () => {
  const head = 'msgid ""\nmsgstr ""\n"Language: en\\n"\n'
  it('带 msgctxt 的同 msgid 是两条不同的消息', () => {
    const a = `${head}\nmsgctxt "甲"\nmsgid "、"\nmsgstr ", "\n`
    const b = `${head}\nmsgctxt "乙"\nmsgid "、"\nmsgstr "; "\n`
    const r = mergePo('', a, b)
    expect(r.conflicts).toEqual([])
    expect(r.text).toContain('msgctxt "甲"')
    expect(r.text).toContain('msgctxt "乙"')
  })
})

describe('resolveParityConflicts', () => {
  it('README 工作包表：只有数字格不同的行取 main 的；文字格不同的不碰', () => {
    const numeric = `## 工作包\n\n${conflict(['| #1 | 绘图 | 4 | 2 |'], ['| #1 | 绘图 | 3 | 1 |'])}\n`
    expect(resolveParityConflicts(numeric, 'docs/parity/README.md')).toMatchObject({ resolved: 1, remaining: 0 })
    const text = `## 工作包\n\n${conflict(['| #1 | 绘图 | 4 | 2 | 第 1 |'], ['| #1 | 绘图 | 3 | 1 | 往后 |'])}\n`
    expect(resolveParityConflicts(text, 'docs/parity/README.md')).toMatchObject({ resolved: 0, remaining: 1 })
  })
  it('统计一节里夹了非表格的句子：不碰', () => {
    const text = `## 统计\n\n${conflict(['说明改了'], ['| 1 |'])}\n`
    expect(resolveParityConflicts(text, 'docs/parity/atas-x.md').remaining).toBe(1)
  })
  it('diff3 风格（带 ||||||| 的基线）也能解', () => {
    const text = `## 统计\n\n<<<<<<< HEAD\n| 1 |\n||||||| base\n| 0 |\n=======\n| 2 |\n>>>>>>> origin/main\n`
    const r = resolveParityConflicts(text, 'docs/parity/atas-x.md')
    expect(r.text).toBe('## 统计\n\n| 2 |\n')
  })
})

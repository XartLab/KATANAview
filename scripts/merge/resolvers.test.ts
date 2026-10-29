// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { freeFragmentName, isInfraPath, mergePo, resolveParityConflicts, resolveParityRows } from './resolvers.mjs'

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

describe('resolveParityRows', () => {
  const base = '## 1. 正文\n\n| # | 功能 |\n|---|---|\n| 1 | 甲 |\n| 2 | 乙 |\n'
  it('main 新增的行放在它在 main 里前一行的后面；两边各自升序时合出来按编号排', () => {
    const text = `## 1. 正文\n\n${conflict(['| 3 | 分支 |', '| 5 | 分支二 |'], ['| 4 | main |'])}\n`
    const r = resolveParityRows(text, base)
    expect(r.text).toBe('## 1. 正文\n\n| 3 | 分支 |\n| 4 | main |\n| 5 | 分支二 |\n')
  })
  it('各节的编号各自编：别的节里同编号的行不是这一行的祖先', () => {
    const other = `${base}\n## 2. 其他\n\n| # | 功能 |\n|---|---|\n| 1 | 别节的甲 |\n`
    const text = `## 2. 其他\n\n${conflict(['| 1 | 改了 |'], ['| 1 | 别的改法 |'])}\n`
    expect(resolveParityRows(text, other).conflictKeys).toEqual(['1'])
  })
  it('块里夹了不是表格行的文字、或编号重复：不碰', () => {
    const mixed = `## 1. 正文\n\n${conflict(['说明', '| 1 | 甲 |'], ['| 1 | 乙 |'])}\n`
    expect(resolveParityRows(mixed, base)).toMatchObject({ resolved: 0, remaining: 1 })
    const dup = `## 1. 正文\n\n${conflict(['| 1 | 甲 |', '| 1 | 丙 |'], ['| 1 | 乙 |'])}\n`
    expect(resolveParityRows(dup, base)).toMatchObject({ resolved: 0, remaining: 1 })
  })
  it('一边删了一行：另一边没动就跟着删，另一边改了是冲突', () => {
    const del = `## 1. 正文\n\n${conflict([], ['| 2 | 乙改 |'])}\n`
    expect(resolveParityRows(del, base).conflictKeys).toEqual(['2'])
    const gone = `## 1. 正文\n\n${conflict([], ['| 2 | 乙 |'])}\n`
    expect(resolveParityRows(gone, base).text).toBe('## 1. 正文\n\n')
  })
})

describe('isInfraPath', () => {
  it('只认 .github/ 与 scripts/ci/', () => {
    expect(isInfraPath('.github/workflows/ci.yml')).toBe(true)
    expect(isInfraPath('scripts/ci/x.mjs')).toBe(true)
    expect(isInfraPath('scripts/merge/x.mjs')).toBe(false)
    expect(isInfraPath('docs/.github/x')).toBe(false)
  })
})

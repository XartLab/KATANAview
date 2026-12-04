// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  applyTranslations,
  changedTranslations,
  collectTranslations,
  fillTranslations,
  freeFragmentName,
  isInfraPath,
  mergePo,
  resolveDecisions,
  resolveParityConflicts,
  resolveParityRows,
} from './resolvers.mjs'

const conflict = (ours: string[], theirs: string[]) =>
  ['<<<<<<< HEAD', ...ours, '=======', ...theirs, '>>>>>>> origin/main'].join('\n')

describe('resolveDecisions', () => {
  const head = '# 决策记录\n\n只记用户确认过的决定。\n\n'
  const sec = (title: string, body = `- ${title} 的正文`) => `## ${title}\n\n${body}\n`
  const doc = (...sections: string[]) => head + sections.join('\n')
  const old = [sec('2026-11-26 · 甲'), sec('2026-11-25 · 乙')]
  const base = doc(...old)

  it('两边各在开头加一节：两节都留，main 的在前，分支的跟着它在分支里的位置', () => {
    const ours = doc(sec('2026-11-27 · 分支的'), sec('2026-11-20 · 分支补记的旧事'), ...old)
    const theirs = doc(sec('2026-11-27 · main 的'), ...old)
    expect(resolveDecisions(base, ours, theirs)).toEqual({
      text: doc(sec('2026-11-27 · main 的'), sec('2026-11-27 · 分支的'), sec('2026-11-20 · 分支补记的旧事'), ...old),
      conflicts: [],
    })
  })
  it('main 插在中间的节留在原处，没动的节空行照旧', () => {
    const odd = sec('2026-11-25 · 乙', '- 乙\n\n')
    const b2 = doc(old[0], odd)
    const ours = doc(sec('2026-11-27 · 分支的'), old[0], odd)
    const theirs = doc(old[0], sec('2026-11-26 · main 补记'), odd)
    expect(resolveDecisions(b2, ours, theirs).text).toBe(
      doc(sec('2026-11-27 · 分支的'), old[0], sec('2026-11-26 · main 补记'), odd),
    )
  })
  it('两边加了一模一样的节：只留一份', () => {
    const both = doc(sec('2026-11-27 · 同一条'), ...old)
    expect(resolveDecisions(base, both, both).text).toBe(both)
  })
  it('只有一边改了已有的节：取改过的', () => {
    const ours = doc(sec('2026-11-27 · 分支的'), sec('2026-11-26 · 甲', '- 改过'), old[1])
    const theirs = doc(sec('2026-11-27 · main 的'), ...old)
    expect(resolveDecisions(base, ours, theirs).text).toBe(
      doc(sec('2026-11-27 · main 的'), sec('2026-11-27 · 分支的'), sec('2026-11-26 · 甲', '- 改过'), old[1]),
    )
  })
  it('同一节两边改得不一样、有一边删了节、两边新加的同名节正文不同：仍是真冲突', () => {
    const edit = (body: string) => doc(sec('2026-11-26 · 甲', body), old[1])
    expect(resolveDecisions(base, edit('- 分支改'), edit('- main 改'))).toEqual({
      text: null,
      conflicts: ['## 2026-11-26 · 甲：两边改得不一样'],
    })
    expect(resolveDecisions(base, doc(old[1]), base).conflicts).toEqual(['## 2026-11-26 · 甲：一边删了'])
    const added = (body: string) => doc(sec('2026-11-27 · 新', body), ...old)
    expect(resolveDecisions(base, added('- 分支'), added('- main')).conflicts).toEqual([
      '## 2026-11-27 · 新：两边新加的写得不一样',
    ])
  })
  it('开头的说明两边改得不一样：真冲突', () => {
    const intro = (s: string) => `# 决策记录\n\n${s}\n\n` + old.join('\n')
    expect(resolveDecisions(base, intro('分支'), intro('main')).conflicts).toEqual(['开头的说明：两边改得不一样'])
  })
})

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

describe('collectTranslations / fillTranslations（extract 搬动条目后把译文填回去，#1320）', () => {
  const head = 'msgid ""\nmsgstr ""\n"Language: en\\n"\n'
  const entry = (id: string, str: string, context?: string) =>
    `${context ? `msgctxt "${context}"\n` : ''}msgid "${id}"\nmsgstr "${str}"\n`
  const file = (...entries: string[]) => `${head}\n${entries.join('\n')}`

  it('收有译文的条目（含上下文），留空的不收；同一条先到的算数', () => {
    const map = collectTranslations([
      file(entry('甲', 'A'), entry('乙', '')),
      file(entry('甲', 'A later'), entry('关闭', 'Close', '按钮')),
    ])
    expect([...map.values()]).toEqual(['msgstr "A"', 'msgstr "Close"'])
  })

  it('只填留空的条目，有译文的不动，没收到的仍留空', () => {
    const translations = collectTranslations([file(entry('甲', 'A'), entry('乙', 'B'))])
    const { text, filled } = fillTranslations(file(entry('甲', ''), entry('乙', 'kept'), entry('丙', '')), translations)
    expect(filled).toBe(1)
    expect(text).toContain('msgid "甲"\nmsgstr "A"')
    expect(text).toContain('msgid "乙"\nmsgstr "kept"')
    expect(text).toContain('msgid "丙"\nmsgstr ""')
  })

  it('上下文不同是两条：带上下文的留空条目不会被不带上下文的译文填上', () => {
    const translations = collectTranslations([file(entry('关闭', 'Off'))])
    expect(fillTranslations(file(entry('关闭', '', '按钮')), translations).filled).toBe(0)
  })
})

describe('changedTranslations / applyTranslations（一边改过的译文要在所有份目录里改，#1320）', () => {
  const head = 'msgid ""\nmsgstr ""\n"Language: en\\n"\n'
  const file = (...entries: [string, string][]) =>
    `${head}\n${entries.map(([id, str]) => `msgid "${id}"\nmsgstr "${str}"\n`).join('\n')}`

  it('两边相对祖先改过的算数，两边都改取分支，没改的、留空的不算', () => {
    const base = file(['甲', 'A'], ['乙', 'B'], ['丙', 'C'], ['丁', 'D'])
    const ours = file(['甲', 'A'], ['乙', 'B-branch'], ['丙', 'C-branch'], ['丁', ''])
    const theirs = file(['甲', 'A-main'], ['乙', 'B'], ['丙', 'C-main'], ['丁', 'D-main'])
    expect([...changedTranslations(base, ours, theirs)]).toEqual([
      ['msgid "甲"', 'msgstr "A-main"'],
      ['msgid "丙"', 'msgstr "C-branch"'],
      ['msgid "丁"', 'msgstr "D-main"'],
      ['msgid "乙"', 'msgstr "B-branch"'],
    ])
  })

  it('写进同一条的条目，已经一样的不算改，别的条目不动', () => {
    const map = changedTranslations(
      file(['甲', 'A'], ['乙', 'B']),
      file(['甲', 'A'], ['乙', 'B']),
      file(['甲', 'A2'], ['乙', 'B']),
    )
    const { text, changed } = applyTranslations(file(['甲', 'A'], ['乙', 'B'], ['甲2', 'x']), map)
    expect(changed).toBe(1)
    expect(text).toContain('msgid "甲"\nmsgstr "A2"')
    expect(text).toContain('msgid "乙"\nmsgstr "B"')
    expect(applyTranslations(text, map).changed).toBe(0)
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

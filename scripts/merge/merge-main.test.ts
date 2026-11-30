// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { describeResult, mergeInto } from './merge-main.mjs'
import { commitAll, initRepo, read, removeDir, run, tempDir, write } from './repo-fixture.ts'

const header = 'msgid ""\nmsgstr ""\n"Language: en\\n"\n'
const po = (...entries: [string, string][]) =>
  `${header}\n${entries.map(([id, str]) => `#: src/a.ts\nmsgid "${id}"\nmsgstr "${str}"\n`).join('\n')}`
const stats = (n: number) =>
  `# 对齐表\n\n## 统计\n\n| 节 | 行数 |\n|---|---|\n| 全部 | ${n} |\n\n## 1. 正文\n\n| 功能 | 状态 |\n|---|---|\n| 甲 | 有 |\n| 乙 | 没有 |\n`
const fragment = (body: string) => `project: app\nkind: Added\nbody: "${body}"\ntime: 2026-10-27T00:00:00Z\n`
const FRAG = '.changes/unreleased/app-Added-20261027-000000.yaml'

let dir: string
beforeEach(() => {
  dir = tempDir('merge-main')
})
afterEach(() => removeDir(dir))

/** 基础提交 + main 与分支各改一遍，分支停在 feature 上。 */
function scenario(opts: { realConflict: boolean; parityRowConflict?: boolean }) {
  initRepo(dir, {
    'src/i18n/locales/en.po': po(['甲', 'A'], ['乙', 'B']),
    'docs/parity/atas-x.md': stats(10),
    '.changes/unreleased/.gitkeep': '',
    'src/code.ts': 'export const x = 1\n',
  })
  run(dir, 'switch', '-q', '-c', 'feature')
  write(
    dir,
    'src/i18n/locales/en.po',
    po(['甲', 'A'], ['乙', 'B'], ['分支新增', 'branch only'], ['同名', 'from branch']),
  )
  write(
    dir,
    'docs/parity/atas-x.md',
    opts.parityRowConflict ? stats(10).replace('| 甲 | 有 |', '| 甲 | 部分 |') : stats(10),
  )
  write(dir, FRAG, fragment('branch fragment'))
  if (opts.realConflict) write(dir, 'src/code.ts', 'export const x = 2\n')
  commitAll(dir, 'feature')
  run(dir, 'switch', '-q', 'main')
  write(dir, 'src/i18n/locales/en.po', po(['甲', 'A'], ['乙', 'B'], ['main 新增', 'main only'], ['同名', 'from main']))
  write(
    dir,
    'docs/parity/atas-x.md',
    stats(12).replace('| 甲 | 有 |', opts.parityRowConflict ? '| 甲 | 没有 |' : '| 甲 | 有 |'),
  )
  write(dir, FRAG, fragment('main fragment'))
  if (opts.realConflict) write(dir, 'src/code.ts', 'export const x = 3\n')
  commitAll(dir, 'main moves')
  run(dir, 'switch', '-q', 'feature')
}

describe('merge:main 机械冲突', () => {
  it('.po 取并集、统计取 main 的、片段撞名改名：全解掉并提交合并', () => {
    scenario({ realConflict: false })
    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })

    expect(r.conflicts).toEqual([])
    expect(r.committed).toBe(true)
    expect(run(dir, 'rev-list', '--parents', '-n1', 'HEAD').split(' ')).toHaveLength(3) // 合并提交有两个父提交

    const merged = read(dir, 'src/i18n/locales/en.po')
    expect(merged).toContain('msgid "main 新增"')
    expect(merged).toContain('msgid "分支新增"')
    expect(merged).not.toMatch(/^(?:<<<<<<<|=======|>>>>>>>)/m)
    // 同一条文案两边都改了：取分支，并列出来
    expect(merged).toContain('msgstr "from branch"')
    expect(r.poConflicts.map((c) => [c.msgid, c.ours, c.theirs])).toEqual([
      ['msgid "同名"', 'msgstr "from branch"', 'msgstr "from main"'],
    ])

    expect(read(dir, 'docs/parity/atas-x.md')).toBe(stats(12))

    const files = readdirSync(join(dir, '.changes/unreleased')).filter((f) => f.endsWith('.yaml'))
    expect(files.sort()).toEqual(['app-Added-20261027-000000.yaml', 'app-Added-20261027-000001.yaml'])
    expect(read(dir, FRAG)).toContain('main fragment')
    expect(read(dir, '.changes/unreleased/app-Added-20261027-000001.yaml')).toContain('branch fragment')
    expect(r.resolved.fragments).toEqual([{ from: FRAG, to: '.changes/unreleased/app-Added-20261027-000001.yaml' }])
    expect(run(dir, 'status', '--porcelain')).toBe('')
  })

  it('只有一边改了译文：取改过的那一边，不当冲突', () => {
    initRepo(dir, { 'src/i18n/locales/en.po': po(['甲', 'A'], ['乙', 'B']) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, 'src/i18n/locales/en.po', po(['甲', 'A2'], ['乙', 'B'], ['分支', 'x']))
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(dir, 'src/i18n/locales/en.po', po(['甲', 'A'], ['乙', 'B2'], ['主线', 'y']))
    commitAll(dir, 'main')
    run(dir, 'switch', '-q', 'feature')

    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(r.conflicts).toEqual([])
    expect(r.poConflicts).toEqual([])
    const merged = read(dir, 'src/i18n/locales/en.po')
    expect(merged).toContain('msgstr "A2"')
    expect(merged).toContain('msgstr "B2"')
  })

  it('面板目录里的 .po（src/panels/<面板>/locales）也取并集，extract 动到的面板目录也算进合并提交（#1320）', () => {
    const DOM = 'src/panels/dom/locales/en.po'
    const TAPE = 'src/panels/tape/locales/en.po'
    initRepo(dir, { [DOM]: po(['甲', 'A']), [TAPE]: po(['丙', 'C']) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, DOM, po(['甲', 'A'], ['分支新增', 'branch only']))
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(dir, DOM, po(['甲', 'A'], ['主线新增', 'main only']))
    commitAll(dir, 'main')
    run(dir, 'switch', '-q', 'feature')

    const r = mergeInto({ cwd: dir, ref: 'main', extract: `printf '\\n# extracted\\n' >> ${TAPE}` })
    expect(r.conflicts).toEqual([])
    expect(r.resolved.po).toEqual([DOM])
    const merged = read(dir, DOM)
    expect(merged).toContain('msgid "分支新增"')
    expect(merged).toContain('msgid "主线新增"')
    // 冲突的只有 dom 的目录，extract 改的是 tape 的目录：它也进了合并提交，工作区是干净的。
    expect(read(dir, TAPE)).toContain('# extracted')
    expect(run(dir, 'status', '--porcelain')).toBe('')
  })

  it('旧版式分支合进已按面板拆开的 main：extract 把新条目搬进面板目录，译文跟着填回去（#1320）', () => {
    const REST = 'src/i18n/locales/en.po'
    const DOM = 'src/panels/dom/locales/en.po'
    // main：乙搬进了 dom 的目录；分支（旧版式）：改了乙的译文，又在大目录里新加了丙。
    initRepo(dir, { [REST]: po(['甲', 'A'], ['乙', 'B']) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, REST, po(['甲', 'A'], ['乙', 'B2'], ['丙', 'C']))
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(dir, REST, po(['甲', 'A']))
    write(dir, DOM, po(['乙', 'B']))
    commitAll(dir, 'main splits catalogs')
    run(dir, 'switch', '-q', 'feature')

    // 假的 extract：只留甲在大目录，乙和丙搬进 dom 的目录，译文留空（真的 lingui extract 就是这样）。
    const fakeExtract = [
      `printf '%s\\n' 'msgid ""' 'msgstr ""' '' 'msgid "甲"' 'msgstr "A"' > ${REST}`,
      `printf '%s\\n' 'msgid ""' 'msgstr ""' '' 'msgid "乙"' 'msgstr ""' '' 'msgid "丙"' 'msgstr ""' > ${DOM}`,
    ].join(' && ')
    const r = mergeInto({ cwd: dir, ref: 'main', extract: fakeExtract })
    expect(r.conflicts).toEqual([])
    expect(r.committed).toBe(true)
    const dom = read(dir, DOM)
    expect(dom).toContain('msgid "乙"\nmsgstr "B2"')
    expect(dom).toContain('msgid "丙"\nmsgstr "C"')
    expect(run(dir, 'status', '--porcelain')).toBe('')
  })

  it('旧版式分支在大目录新增条目，main 已拆目录且合并无冲突：extract 搬条目后英文不为空（#1568）', () => {
    const REST = 'src/i18n/locales/en.po'
    const CHART = 'src/panels/chart/locales/en.po'
    const many = (prefix: string, n: number): [string, string][] =>
      Array.from({ length: n }, (_, i) => [`${prefix}${i}`, `${prefix}-en-${i}`])
    // main 把图表的条目搬进面板目录；分支（旧版式）在大目录末尾新增图表条目，两边改的位置隔得远，git 不报冲突。
    initRepo(dir, { [REST]: po(...many('图', 3), ...many('杂', 12), ['末', 'end']) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, REST, po(...many('图', 3), ...many('杂', 12), ['末', 'end'], ['图新', 'chart new']))
    commitAll(dir, 'feature adds chart entry in old catalog')
    run(dir, 'switch', '-q', 'main')
    write(dir, REST, po(...many('杂', 12), ['末', 'end']))
    write(dir, CHART, po(...many('图', 3)))
    commitAll(dir, 'main splits catalogs')
    run(dir, 'switch', '-q', 'feature')

    // 假的 extract（真的 lingui extract 一样）：图表条目全进面板目录，译文留空。
    const fakeExtract = [
      `printf '%s\\n' 'msgid ""' 'msgstr ""' '' 'msgid "末"' 'msgstr "end"' > ${REST}`,
      `printf '%s\\n' 'msgid ""' 'msgstr ""' '' 'msgid "图0"' 'msgstr ""' '' 'msgid "图新"' 'msgstr ""' > ${CHART}`,
    ].join(' && ')
    const r = mergeInto({ cwd: dir, ref: 'main', extract: fakeExtract })
    expect(r.conflicts).toEqual([])
    expect(r.committed).toBe(true)
    const chart = read(dir, CHART)
    expect(chart).toContain('msgid "图新"\nmsgstr "chart new"')
    expect(chart).toContain('msgid "图0"\nmsgstr "图-en-0"')
    expect(run(dir, 'status', '--porcelain')).toBe('')
  })

  it('main 改了一条已被分支搬到别处的译文：所有份里的同一条都跟着改（#1320）', () => {
    const REST = 'src/i18n/locales/en.po'
    const DOM = 'src/panels/dom/locales/en.po'
    // 分支（已拆目录）把乙搬进了 dom 的目录；main（旧版式）把乙的译文从 B 改成 B-main。
    initRepo(dir, { [REST]: po(['甲', 'A'], ['乙', 'B']) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, REST, po(['甲', 'A']))
    write(dir, DOM, po(['乙', 'B']))
    commitAll(dir, 'feature splits catalogs')
    run(dir, 'switch', '-q', 'main')
    write(dir, REST, po(['甲', 'A-main'], ['乙', 'B-main']))
    commitAll(dir, 'main edits')
    run(dir, 'switch', '-q', 'feature')

    // 假的 extract：乙留在 dom 的目录（译文照原样），大目录里只留甲。
    const fakeExtract = [`printf '%s\\n' 'msgid ""' 'msgstr ""' '' 'msgid "甲"' 'msgstr "A-main"' > ${REST}`].join(
      ' && ',
    )
    const r = mergeInto({ cwd: dir, ref: 'main', extract: fakeExtract })
    expect(r.conflicts).toEqual([])
    expect(read(dir, DOM)).toContain('msgid "乙"\nmsgstr "B-main"')
    expect(run(dir, 'status', '--porcelain')).toBe('')
  })

  it('有真代码冲突：前三类照样解掉，真冲突被列出，合并停在进行中', () => {
    scenario({ realConflict: true })
    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })

    expect(r.conflicts).toEqual(['src/code.ts'])
    expect(r.committed).toBe(false)
    expect(existsSync(join(dir, '.git/MERGE_HEAD'))).toBe(true)
    // 代码文件原样留着冲突标记，没被碰
    expect(read(dir, 'src/code.ts')).toContain('<<<<<<<')
    // 机械的三类已经解好并暂存
    expect(run(dir, 'diff', '--name-only', '--diff-filter=U')).toBe('src/code.ts')
    expect(read(dir, 'docs/parity/atas-x.md')).toBe(stats(12))
    expect(read(dir, 'src/i18n/locales/en.po')).toContain('msgid "main 新增"')
    expect(describeResult(r)).toContain('src/code.ts')
  })

  it('对齐表正文的行冲突不自动解，只解统计表那一块', () => {
    scenario({ realConflict: false, parityRowConflict: true })
    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })

    expect(r.conflicts).toEqual(['docs/parity/atas-x.md'])
    const text = read(dir, 'docs/parity/atas-x.md')
    expect(text).toContain('| 全部 | 12 |') // 统计那块已经取了 main 的
    expect(text).toContain('<<<<<<<') // 行的冲突还在
    expect(text).toContain('| 甲 | 部分 |')
    expect(text).toContain('| 甲 | 没有 |')
    expect(r.committed).toBe(false)
  })

  it('已经包含 main：不做事', () => {
    initRepo(dir, { 'a.txt': '1\n' })
    run(dir, 'switch', '-q', '-c', 'feature')
    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(r.upToDate).toBe(true)
    expect(r.committed).toBe(false)
  })

  it('合并后跑 extract（去重排序）并把它的改动算进合并提交', () => {
    scenario({ realConflict: false })
    const r = mergeInto({ cwd: dir, ref: 'main', extract: "printf '\\n# extracted\\n' >> src/i18n/locales/en.po" })
    expect(r.committed).toBe(true)
    expect(read(dir, 'src/i18n/locales/en.po')).toContain('# extracted')
    expect(run(dir, 'status', '--porcelain')).toBe('')
  })

  it('对齐表相邻的行各改一行、各在末尾加一行：按编号合，都留着', () => {
    const table = (rows: string[]) =>
      `# 对齐表\n\n## 1. 正文\n\n| # | 功能 | 状态 |\n|---|---|---|\n${rows.join('\n')}\n\n## 2. 其他\n\n| # | 功能 | 状态 |\n|---|---|---|\n| 1 | 另一节的一 | 有 |\n`
    initRepo(dir, { 'docs/parity/tv.md': table(['| 1 | 甲 | 没有 |', '| 2 | 乙 | 没有 |', '| 3 | 丙 | 没有 |']) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(
      dir,
      'docs/parity/tv.md',
      table(['| 1 | 甲 | 没有 |', '| 2 | 乙 | 有 |', '| 3 | 丙 | 没有 |', '| 5 | 分支新增 | 有 |']),
    )
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(
      dir,
      'docs/parity/tv.md',
      table(['| 1 | 甲 | 部分 |', '| 2 | 乙 | 没有 |', '| 3 | 丙 | 有 |', '| 4 | main 新增 | 有 |']),
    )
    commitAll(dir, 'main')
    run(dir, 'switch', '-q', 'feature')

    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(r.conflicts).toEqual([])
    expect(r.resolved.rows).toEqual(['docs/parity/tv.md'])
    expect(read(dir, 'docs/parity/tv.md')).toBe(
      table([
        '| 1 | 甲 | 部分 |',
        '| 2 | 乙 | 有 |',
        '| 3 | 丙 | 有 |',
        '| 4 | main 新增 | 有 |',
        '| 5 | 分支新增 | 有 |',
      ]),
    )
    expect(r.committed).toBe(true)
  })

  it('对齐表同一行两边改得不一样：只有这一行留标记并列出编号，别的行照合', () => {
    const table = (rows: string[]) => `## 1. 正文\n\n| # | 功能 | 状态 |\n|---|---|---|\n${rows.join('\n')}\n`
    initRepo(dir, { 'docs/parity/tv.md': table(['| W01 | 甲 | 没有 |', '| W02 | 乙 | 没有 |']) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, 'docs/parity/tv.md', table(['| W01 | 甲 | 有 |', '| W02 | 乙 | 部分 |']))
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(dir, 'docs/parity/tv.md', table(['| W01 | 甲 | 部分 |', '| W02 | 乙 | 没有 |']))
    commitAll(dir, 'main')
    run(dir, 'switch', '-q', 'feature')

    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(r.committed).toBe(false)
    expect(r.conflicts).toEqual(['docs/parity/tv.md'])
    expect(r.rowConflicts).toEqual([{ file: 'docs/parity/tv.md', keys: ['W01'] }])
    const text = read(dir, 'docs/parity/tv.md')
    expect(text).toContain('| W02 | 乙 | 部分 |')
    expect(text).toMatch(/<<<<<<< [^\n]*\n\| W01 \| 甲 \| 有 \|\n=======\n\| W01 \| 甲 \| 部分 \|\n>>>>>>> /)
    expect(describeResult(r)).toContain('W01')
  })

  it('ADR 索引：两边各加一个编号，按编号并集排序；同一编号写得不同才冲突', () => {
    const index = (rows: string[]) =>
      `# 架构决策记录\n\n## 索引\n\n| # | 标题 | 状态 |\n|---|---|---|\n${rows.join('\n')}\n`
    const row = (n: string, title: string) => `| [${n}](./${n}-x.md) | ${title} | 已采纳 |`
    const baseRows = [row('0001', '甲'), row('0002', '乙')]
    initRepo(dir, { 'docs/architecture/adr/README.md': index(baseRows) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, 'docs/architecture/adr/README.md', index([...baseRows, row('0041', '分支'), row('0042', '分支二')]))
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(dir, 'docs/architecture/adr/README.md', index([...baseRows, row('0040', 'main'), row('0041', '主线的')]))
    commitAll(dir, 'main')
    run(dir, 'switch', '-q', 'feature')

    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(r.rowConflicts).toEqual([{ file: 'docs/architecture/adr/README.md', keys: ['0041'] }])
    const text = read(dir, 'docs/architecture/adr/README.md')
    const order = [...text.matchAll(/^(?:\| \[(\d{4})\]|<<<<<<<|>>>>>>>)/gm)].map((m) => m[1] ?? m[0])
    expect(order).toEqual(['0001', '0002', '0040', '<<<<<<<', '0041', '0041', '>>>>>>>', '0042'])

    // 编号不撞：全部解掉
    run(dir, 'merge', '--abort')
    write(dir, 'docs/architecture/adr/README.md', index([...baseRows, row('0041', '分支')]))
    commitAll(dir, 'feature renumbered')
    run(dir, 'switch', '-q', 'main')
    write(dir, 'docs/architecture/adr/README.md', index([...baseRows, row('0040', 'main')]))
    commitAll(dir, 'main again')
    run(dir, 'switch', '-q', 'feature')
    const again = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(again.conflicts).toEqual([])
    expect(again.resolved.adr).toEqual(['docs/architecture/adr/README.md'])
    expect(read(dir, 'docs/architecture/adr/README.md')).toBe(
      index([...baseRows, row('0040', 'main'), row('0041', '分支')]),
    )
  })

  it('决策记录：两边各在开头加一节，两节都留；同一节两边改得不一样仍停下', () => {
    const doc = (...s: string[]) => `# 决策记录\n\n只记用户确认过的决定。\n\n${s.join('\n')}`
    const sec = (title: string, body = '- 正文') => `## ${title}\n\n${body}\n`
    const old = sec('2026-11-26 · 甲')
    initRepo(dir, { 'docs/decisions.md': doc(old) })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, 'docs/decisions.md', doc(sec('2026-11-27 · 分支的'), old))
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(dir, 'docs/decisions.md', doc(sec('2026-11-27 · main 的'), old))
    commitAll(dir, 'main')
    run(dir, 'switch', '-q', 'feature')

    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(r.conflicts).toEqual([])
    expect(r.committed).toBe(true)
    expect(r.resolved.decisions).toEqual(['docs/decisions.md'])
    expect(read(dir, 'docs/decisions.md')).toBe(doc(sec('2026-11-27 · main 的'), sec('2026-11-27 · 分支的'), old))

    write(dir, 'docs/decisions.md', doc(sec('2026-11-27 · main 的', '- 分支改'), sec('2026-11-27 · 分支的'), old))
    commitAll(dir, 'feature edits')
    run(dir, 'switch', '-q', 'main')
    write(dir, 'docs/decisions.md', doc(sec('2026-11-27 · main 的', '- main 改'), old))
    commitAll(dir, 'main edits')
    run(dir, 'switch', '-q', 'feature')
    const again = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(again.conflicts).toEqual(['docs/decisions.md'])
    expect(again.notes).toEqual(['docs/decisions.md ## 2026-11-27 · main 的：两边改得不一样'])
    expect(read(dir, 'docs/decisions.md')).toContain('<<<<<<<')
  })

  it('.github/ 与 scripts/ci/ 的冲突取 main 的，main 删了的跟着删，输出列出丢掉的文件', () => {
    initRepo(dir, {
      '.github/workflows/ci.yml': 'name: ci\nrun: a\n',
      'scripts/ci/gate.mjs': 'export const g = 1\n',
      'scripts/ci/old.mjs': 'export const old = 1\n',
      'src/code.ts': 'export const x = 1\n',
    })
    run(dir, 'switch', '-q', '-c', 'feature')
    write(dir, '.github/workflows/ci.yml', 'name: ci\nrun: from-branch\n')
    write(dir, 'scripts/ci/gate.mjs', 'export const g = 2\n')
    write(dir, 'scripts/ci/old.mjs', 'export const old = 2\n')
    write(dir, 'src/code.ts', 'export const x = 5\n')
    commitAll(dir, 'feature')
    run(dir, 'switch', '-q', 'main')
    write(dir, '.github/workflows/ci.yml', 'name: ci\nrun: from-main\n')
    write(dir, 'scripts/ci/gate.mjs', 'export const g = 3\n')
    run(dir, 'rm', '-q', 'scripts/ci/old.mjs')
    commitAll(dir, 'main')
    run(dir, 'switch', '-q', 'feature')

    const r = mergeInto({ cwd: dir, ref: 'main', extract: '' })
    expect(r.conflicts).toEqual([])
    expect(r.committed).toBe(true)
    expect(read(dir, '.github/workflows/ci.yml')).toBe('name: ci\nrun: from-main\n')
    expect(read(dir, 'scripts/ci/gate.mjs')).toBe('export const g = 3\n')
    expect(existsSync(join(dir, 'scripts/ci/old.mjs'))).toBe(false)
    expect(read(dir, 'src/code.ts')).toBe('export const x = 5\n') // 别的文件不受影响
    expect(r.resolved.infra.sort()).toEqual(['.github/workflows/ci.yml', 'scripts/ci/gate.mjs', 'scripts/ci/old.mjs'])
    const text = describeResult(r)
    expect(text).toContain('.github/workflows/ci.yml')
    expect(text).toContain('area:infra')
    expect(run(dir, 'status', '--porcelain')).toBe('')
  })
})

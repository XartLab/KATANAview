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
})

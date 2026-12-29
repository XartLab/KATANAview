// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { mergeBatch } from './merge-batch.mjs'
import { addPr, commitAll, initOriginAndClone, removeDir, run, tempDir, write } from './repo-fixture.ts'

let root: string
let origin: string
let work: string
let gate: string
let gateLog: string

// 假门禁：工作区里有 bad.txt 就红；x.txt 与 y.txt 同时有也红（两个 PR 各自绿、合起来红）。每次跑记一行当时的 PR 号。
const GATE = `import { appendFileSync, existsSync } from 'node:fs'
appendFileSync(process.env.GATE_LOG, process.env.MERGE_BATCH_PRS + '\\n')
process.exit(existsSync('bad.txt') || (existsSync('x.txt') && existsSync('y.txt')) ? 1 : 0)
`

beforeEach(() => {
  root = tempDir('merge-batch')
  ;({ origin, work } = initOriginAndClone(root, { 'a.txt': 'one\ntwo\nthree\n', 'README.md': 'hi\n' }))
  gate = join(root, 'gate.mjs')
  gateLog = join(root, 'gate.log')
  write(root, 'gate.mjs', GATE)
  process.env.GATE_LOG = gateLog
})
afterEach(() => {
  delete process.env.GATE_LOG
  removeDir(root)
})

const batch = (prs: number[]) =>
  mergeBatch({
    cwd: work,
    prs,
    // 门禁经 sh -c 跑：路径加单引号，Windows 的反斜杠路径才不被 sh 当转义吃掉。
    gate: `node '${gate}'`,
    install: '',
    extract: '',
    outDir: join(root, 'out'),
    now: new Date('2026-10-27T10:00:00Z'),
  })
const runs = () => (existsSync(gateLog) ? readFileSync(gateLog, 'utf8').trim().split('\n') : [])

// 每条要 git init 若干仓库并起 node 当假门禁（二分那条一共起 5 次），空闲机器上最慢的一条 3.4 秒，机器忙时超过默认 5 秒；
// 都是同步起子进程，没有干等，只放宽超时，不改断言（#1403）。
describe('merge:batch', { timeout: 120_000 }, () => {
  it('全绿：只跑一次门禁，全部可合，报出合出来的提交', () => {
    addPr(origin, 1, { 'p1.txt': '1\n' })
    addPr(origin, 2, { 'p2.txt': '2\n' })
    addPr(origin, 3, { 'p3.txt': '3\n' })
    const r = batch([1, 2, 3])

    expect(runs()).toEqual(['1 2 3'])
    expect(r.green).toEqual([1, 2, 3])
    expect(r.culprits).toEqual([])
    expect(r.skipped).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.greenSha).toMatch(/^[0-9a-f]{40}$/)
    expect(r.report).toContain('可以合：#1 #2 #3')
    expect(r.report).toContain(r.greenSha)
    expect(readFileSync(r.reportFile, 'utf8')).toBe(r.report)
    expect(r.reportFile).toContain('merge-batch-20261027-100000.md')
  })

  it('e2e：只改源码的 PR 按 impact.json 挑出 spec；PR 改的 spec 单列；环境变量给门禁', () => {
    write(origin, 'e2e/impact.json', JSON.stringify({ 'src/shell/**': ['e2e/main-menu.spec.ts', 'e2e/gone.spec.ts'] }))
    write(origin, 'e2e/main-menu.spec.ts', 'x\n')
    commitAll(origin, 'e2e 表')
    addPr(origin, 1, { 'src/shell/A.tsx': 'x\n' })
    addPr(origin, 2, { 'e2e/own.spec.ts': 'x\n' })
    write(
      root,
      'gate.mjs',
      GATE.replace(
        'process.exit(',
        `appendFileSync(process.env.GATE_LOG, 'E2E ' + process.env.MERGE_BATCH_E2E_FILES + '\\n')\nprocess.exit(`,
      ),
    )
    const r = batch([1, 2])

    expect(r.runs[0].own).toEqual(['e2e/own.spec.ts'])
    expect(r.runs[0].mapped).toEqual(['e2e/main-menu.spec.ts'])
    expect(runs()[1]).toBe('E2E e2e/own.spec.ts e2e/main-menu.spec.ts')
    expect(r.report).toContain('PR 改的：e2e/own.spec.ts；映射来的：e2e/main-menu.spec.ts')
  })

  it('某一个让它红：二分找出那一个，其余再验证一次是绿的', () => {
    for (const n of [1, 2, 3, 4, 5]) addPr(origin, n, n === 4 ? { 'bad.txt': 'x\n' } : { [`p${n}.txt`]: `${n}\n` })
    const r = batch([1, 2, 3, 4, 5])

    expect(r.culprits).toEqual([4])
    expect(r.green).toEqual([1, 2, 3, 5])
    expect(r.ok).toBe(false)
    // 5 个 PR、1 个红：全部(红) → 前 2(绿) → 前 3(绿) → 前 4(红) → 去掉 4 后全部(绿)；每组只测一次
    expect(runs()).toEqual(['1 2 3 4 5', '1 2', '1 2 3', '1 2 3 4', '1 2 3 5'])
    expect(r.report).toContain('让门禁变红：#4')
  })

  it('两个 PR 各自绿、合起来红：归给后到的那个', () => {
    addPr(origin, 1, { 'x.txt': '1\n' })
    addPr(origin, 2, { 'p2.txt': '2\n' })
    addPr(origin, 3, { 'y.txt': '3\n' })
    const r = batch([1, 2, 3])
    expect(r.culprits).toEqual([3])
    expect(r.green).toEqual([1, 2])
  })

  it('真冲突的 PR 跳过并记下，门禁看到的是没有它的结果', () => {
    addPr(origin, 1, { 'a.txt': 'one\nTWO\nthree\n' })
    addPr(origin, 2, { 'a.txt': 'one\ntwo!\nthree\n' })
    addPr(origin, 3, { 'p3.txt': '3\n' })
    const r = batch([1, 2, 3])

    expect(r.skipped).toEqual([{ pr: 2, files: ['a.txt'], reason: undefined }])
    expect(r.green).toEqual([1, 3])
    expect(runs()).toEqual(['1 3'])
    expect(r.ok).toBe(false)
    expect(r.report).toContain('#2：`a.txt`')
  })

  it('用完清理：回到原分支和原提交，没有临时分支与 refs，不改远端', () => {
    addPr(origin, 1, { 'p1.txt': '1\n' })
    addPr(origin, 2, { 'bad.txt': 'x\n' })
    const before = run(work, 'rev-parse', 'HEAD')
    const originRefs = run(origin, 'for-each-ref')
    batch([1, 2])

    expect(run(work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(run(work, 'rev-parse', 'HEAD')).toBe(before)
    expect(run(work, 'branch', '--list', 'merge-batch/*')).toBe('')
    expect(run(work, 'for-each-ref', 'refs/merge-batch')).toBe('')
    expect(run(work, 'status', '--porcelain')).toBe('')
    expect(run(origin, 'for-each-ref')).toBe(originRefs)
  })

  it('main 在 PR 之后又前进了：合进去的是最新 main', () => {
    addPr(origin, 1, { 'p1.txt': '1\n' })
    write(origin, 'newer.txt', 'n\n')
    run(origin, 'add', '-A')
    run(origin, 'commit', '-q', '-m', 'main moves')
    const r = batch([1])
    expect(r.base).toBe(run(origin, 'rev-parse', 'main'))
    expect(r.green).toEqual([1])
  })

  it('工作区有没提交的改动：拒绝', () => {
    addPr(origin, 1, { 'p1.txt': '1\n' })
    write(work, 'a.txt', 'dirty\n')
    expect(() => batch([1])).toThrow('没提交的改动')
  })
})

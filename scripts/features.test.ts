// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test } from 'vite-plus/test'
import { coverage, features, featureTags, judge, parityRows, suspects } from './features.mjs'
import { initRepo, read, removeDir, tempDir, write } from './merge/repo-fixture.ts'

const facts = {
  shown: new Map([
    ['出场模板', new Set(['src/exit.ts'])],
    ['存为模板', new Set(['src/exit.ts'])],
    ['{label}触发价', new Set(['src/exit.ts'])],
    ['别处的字', new Set(['src/other.ts'])],
  ]),
  files: new Set(['src/exit.ts']),
  tests: [{ file: 'e2e/exit.spec.ts', tags: new Set(['@feature:出场模板']) }],
}
const item = { name: '出场模板', ui: ['出场模板'], code: ['src/exit.ts'], limit: '—' }

test('状态全由脚本算：点过才算有，界面没有只算代码，都没有就是没有', () => {
  expect(judge(item, facts)).toMatchObject({ state: '有', proof: ['e2e/exit.spec.ts'] })
  expect(judge({ ...item, limit: '只在模拟盘' }, facts).state).toBe('部分')
  expect(judge({ ...item, ui: ['出场模板', '存为模板'] }, facts).state).toBe('有')
  expect(judge({ ...item, ui: ['改过的字'] }, facts)).toMatchObject({ state: '没接界面', gone: ['改过的字'] })
  expect(judge({ ui: [], code: [], limit: '—' }, facts).state).toBe('没有')
  // 别的面板有同样的字不算；带空位的整句算
  expect(judge({ ...item, ui: ['别处的字'] }, facts).state).toBe('没接界面')
  expect(judge({ ...item, name: '触发价', ui: ['{label}触发价'] }, facts).state).toBe('有，没点过')
})

test('标题、注释、近似标签和未标注操作都不能替代功能标签', () => {
  const fake = "test('保存', { tag: '@feature:出场模板' }, async () => save())"
  const text = `// ${fake}
    /* ${fake} */
    test('出场模板', { tag: '@feature:出场模板管理' }, async () => click('出场模板'))`
  const tests = [{ file: 'a.spec.ts', tags: featureTags('a.spec.ts', text) }]
  expect(judge(item, { ...facts, tests })).toMatchObject({ state: '有，没点过', proof: [] })
})

test('仅证据过期也要报错，按提示修复后通过，移除标注后再次报错', () => {
  const cwd = tempDir('features')
  const check = (...args: string[]) =>
    spawnSync(process.execPath, [resolve('scripts/features.mjs'), ...args], { cwd, encoding: 'utf8' })
  const path = 'docs/product/features.md'
  const table =
    '| 功能 | 状态 | 界面上的字 | 代码 | 点过它的测试 | 参照 | 限制 |\n| --- | --- | --- | --- | --- | --- | --- |\n| 出场模板 | 有 | 存为模板 | `src/exit.ts` | `e2e/old.spec.ts` | — | — |\n'
  try {
    initRepo(cwd, {
      [path]: table,
      'src/exit.ts': '',
      'src/locales/zh-CN.po': '#: src/exit.ts\nmsgid "存为模板"\nmsgstr "存为模板"',
      'e2e/new.spec.ts': "test('保存', { tag: ['@smoke', '@feature:出场模板'] }, async () => click('存为模板'))",
    })
    const stale = check()
    expect(stale.status).toBe(1)
    expect(stale.stdout + stale.stderr).toContain('pnpm features --fix')
    expect(read(cwd, path)).toBe(table)
    expect(check('--fix').status).toBe(0)
    expect(read(cwd, path)).toContain('| 有 | 存为模板 | `src/exit.ts` | `e2e/new.spec.ts` |')
    expect(check().status).toBe(0)
    write(cwd, 'e2e/new.spec.ts', "test('保存', async () => click('存为模板'))")
    expect(check().status).toBe(1)
  } finally {
    removeDir(cwd)
  }
})

test('对照表各节各自编号：带上最细一级小节才不会认错行，重号的不认', () => {
  const row = (id: string, state = '没有') => `| ${id} | x | 移动止损 | ${state} | — | — |`
  const rows = parityRows(
    'tv',
    ['## 8. 平台', '### 8.1 筛选', row('3'), '### 8.5 交易', row('3', '有'), row('4'), row('4')].join('\n'),
  )
  expect(rows.get('tv 8.1#3')).toMatchObject({ state: '没有' })
  expect(rows.get('tv 8.5#3')).toMatchObject({ state: '有' })
  expect(rows.get('tv 8.5#4')).toBeNull()
})

test('写着没有、界面上有同样的字：挑出来；两个字的常见词不算', () => {
  const rows = parityRows(
    'atas',
    ['## 3', '| 1 | ADR | 平均日波幅（日线） | 没有 | — | — |', '| 2 | x | 设置 | 没有 | — | — |'].join('\n'),
  )
  const found = suspects(
    [...rows].map(([ref, row]) => ({ ref, row })),
    [
      { text: '平均日波幅', files: ['src/a.ts'] },
      { text: '设置', files: ['src/b.ts'] },
    ],
  )
  expect(found.map((entry: { ref: string }) => entry.ref)).toEqual(['atas 3#1'])
})

test('列数不对当场说清是哪一行', () => {
  const head =
    '| 功能 | 状态 | 界面上的字 | 代码 | 点过它的测试 | 参照 | 限制 |\n| --- | --- | --- | --- | --- | --- | --- |\n'
  expect(() => features(`${head}| 少一列 | 有 | — | — | — | — |`)).toThrow('第 3 行')
})

test('按参照而非功能数汇总。未绑定沿用原状态，暂缓不进剩余数，重号不猜', () => {
  const row = (id: string, state: string) => '| ' + id + ' | title | 场景 | ' + state + ' | 证据 | issue |'
  const text = [
    '## 1 算法',
    row('T1', '没有'),
    row('T2', '没有'),
    row('T3', '等后端'),
    row('T4', '不做'),
    row('T5', '部分'),
  ].join('\n')
  const linked = { ...item, refs: ['talos 1#T1', 'talos 1#T2'] }
  const report = coverage('talos', text, [linked], facts)
  expect(report).toMatchObject({
    total: 5,
    mapped: 2,
    remaining: 2,
    counts: { 有: 2, 等后端: 1, 部分: 1, 不做: 1, 没有: 0 },
  })
  expect(report.details[0].tests).toEqual(['e2e/exit.spec.ts'])
  expect(coverage('talos', text, [linked], { ...facts, tests: [] }).remaining).toBe(4)
  expect(() => coverage('talos', text + '\n' + row('T1', '部分'), [linked], facts)).toThrow(/重号/)
  expect(() => coverage('talos', text, [linked, linked], facts)).toThrow(/重复/)
})

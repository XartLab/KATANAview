// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { features, judge, parityRows, suspects } from './features.mjs'

const facts = {
  shown: new Map([
    ['出场模板', new Set(['src/exit.ts'])],
    ['存为模板', new Set(['src/exit.ts'])],
    ['{label}触发价', new Set(['src/exit.ts'])],
    ['别处的字', new Set(['src/other.ts'])],
  ]),
  files: new Set(['src/exit.ts']),
  tests: [{ file: 'e2e/exit.spec.ts', text: "getByRole('button', { name: '出场模板' })" }],
}
const item = { ui: ['出场模板'], code: ['src/exit.ts'], limit: '—' }

test('状态全由脚本算：点过才算有，界面没有只算代码，都没有就是没有', () => {
  expect(judge(item, facts)).toMatchObject({ state: '有', proof: ['e2e/exit.spec.ts'] })
  expect(judge({ ...item, limit: '只在模拟盘' }, facts).state).toBe('部分')
  expect(judge({ ...item, ui: ['出场模板', '存为模板'] }, facts).state).toBe('有，没点过')
  expect(judge({ ...item, ui: ['改过的字'] }, facts)).toMatchObject({ state: '没接界面', gone: ['改过的字'] })
  expect(judge({ ui: [], code: [], limit: '—' }, facts).state).toBe('没有')
  // 别的面板有同样的字不算；带空位的整句算
  expect(judge({ ...item, ui: ['别处的字'] }, facts).state).toBe('没接界面')
  expect(judge({ ...item, ui: ['{label}触发价'] }, facts).state).toBe('有，没点过')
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

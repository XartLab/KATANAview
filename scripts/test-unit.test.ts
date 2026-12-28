// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { nextStep, RERUN_LIMIT, stillRed } from './test-unit.mjs'

type Row = Parameters<typeof stillRed>[1]['files'][number]
const row = (file: string, tests: Record<string, string>, patch: Partial<Row> = {}): Row => ({
  file,
  project: 'shared',
  failed: Object.values(tests).includes('failed'),
  onlyTimeouts: true,
  brokenSuites: [],
  tests: Object.entries(tests).map(([name, state]) => ({ path: name.split(' > '), state })),
  ...patch,
})
const report = (files: Row[], patch: { reason?: string; unhandled?: number } = {}) => ({
  reason: files.some((one) => one.failed) ? 'failed' : 'passed',
  unhandled: 0,
  files,
  ...patch,
})
const reds = (count: number) => Array.from({ length: count }, (_, i) => row(`/r/${i}.test.ts`, { x: 'failed' }))

describe('第一遍跑完定下一步', () => {
  it('全过才是绿，没报告的退出码 0 不算', () => {
    expect(nextStep(0, report([row('/r/a.test.ts', { x: 'passed' })])).kind).toBe('green')
    expect(nextStep(0, null).kind).toBe('red')
  })

  it('红的文件不多就重跑，同一个文件只跑一遍', () => {
    const two = [row('/r/b.test.ts', { x: 'failed' }), row('/r/a.test.ts', { x: 'failed' }, { project: 'isolated' })]
    expect(nextStep(1, report([...two, two[0]!]))).toEqual({
      kind: 'rerun',
      files: ['/r/a.test.ts', '/r/b.test.ts'],
      together: [],
    })
    expect(nextStep(1, report(reds(RERUN_LIMIT))).kind).toBe('rerun')
    expect(nextStep(1, report(reds(RERUN_LIMIT + 1))).kind).toBe('red')
  })

  it('shared 项目里断言红的跟整组一起重跑，超时的和 isolated 的单独重跑', () => {
    const files = [
      row('/r/a.test.ts', { x: 'failed' }, { onlyTimeouts: false }),
      row('/r/b.test.ts', { x: 'failed' }),
      row('/r/c.test.ts', { x: 'failed' }, { onlyTimeouts: false, project: 'isolated' }),
    ]
    expect(nextStep(1, report(files))).toEqual({
      kind: 'rerun',
      files: ['/r/b.test.ts', '/r/c.test.ts'],
      together: ['/r/a.test.ts'],
    })
  })

  it.each([
    ['有没归到用例的异常', 1, report(reds(1), { unhandled: 1 })],
    ['被信号杀掉', null, report(reds(1))],
    ['退出码不是 1', 137, report(reds(1))],
    ['中途停了', 1, report(reds(1), { reason: 'interrupted' })],
    ['退出非零但没有红文件', 1, report([])],
  ])('%s：不重跑，直接红', (_, status, first) => {
    expect(nextStep(status, first).kind).toBe('red')
  })
})

describe('单独重跑以后', () => {
  const file = '/r/a.test.ts'
  const first = report([row(file, { x: 'failed', y: 'passed' })])

  it('原来红的那条跑了并且过了，才算偶发', () => {
    expect(stillRed(file, first, 0, report([row(file, { x: 'passed', y: 'passed' })]))).toEqual([])
    expect(stillRed(file, first, 0, report([row(file, { x: 'skipped', y: 'passed' })]))).toHaveLength(1)
    expect(stillRed(file, first, 0, report([row(file, { y: 'passed' })]))).toHaveLength(1)
    expect(stillRed(file, first, 1, report([row(file, { x: 'failed' })]))).toHaveLength(1)
    expect(stillRed(file, first, 0, null)).toHaveLength(1)
  })

  it('整组重跑时别的文件只超时了不算，断言红就算红；自己还红就是红', () => {
    const other = row('/r/other.test.ts', { z: 'failed' })
    expect(stillRed(file, first, 1, report([row(file, { x: 'passed', y: 'passed' }), other]))).toEqual([])
    expect(stillRed(file, first, 1, report([row(file, { x: 'passed', y: 'failed' }), other]))).toHaveLength(1)
    const broken = { ...other, onlyTimeouts: false }
    expect(stillRed(file, first, 1, report([row(file, { x: 'passed', y: 'passed' }), broken]))).toHaveLength(1)
  })

  it('第一遍有的用例少了、换了位置、同名认不出：都算红', () => {
    const rows = (...tests: [string[], string][]) => ({ tests: tests.map(([path, state]) => ({ path, state })) })
    const twins = report([row(file, {}, { failed: true, ...rows([['x'], 'failed'], [['x'], 'passed']) })])
    expect(stillRed(file, twins, 0, report([row(file, { x: 'passed' })]))).not.toEqual([])
    expect(stillRed(file, twins, 0, report([row(file, {}, rows([['x'], 'passed'], [['x'], 'passed']))]))).toHaveLength(
      1,
    )
    const group = report([
      row(file, { 'g > x': 'skipped', 'g > y': 'skipped' }, { failed: true, brokenSuites: [['g']] }),
    ])
    expect(stillRed(file, group, 0, report([row(file, { 'g > y': 'passed' })]))).toHaveLength(1)
    const gone = report([row(file, { x: 'failed' }, { brokenSuites: [['g']] })])
    expect(stillRed(file, gone, 0, report([row(file, { x: 'passed' })]))).toHaveLength(1)
    const nested = report([row(file, { 'g > x': 'failed' })])
    expect(stillRed(file, nested, 0, report([row(file, {}, rows([['g > x'], 'passed']))]))).toHaveLength(1)
  })

  it('钩子挂了的：那一组里每一条都要跑过', () => {
    const broken = report([row(file, { 'g > x': 'skipped', y: 'passed' }, { failed: true, brokenSuites: [['g']] })])
    expect(stillRed(file, broken, 0, report([row(file, { 'g > x': 'passed', y: 'skipped' })]))).toEqual([])
    expect(stillRed(file, broken, 0, report([row(file, { 'g > x': 'skipped', y: 'passed' })]))).toHaveLength(1)
    const whole = report([row(file, {}, { failed: true, brokenSuites: [[]] })])
    expect(stillRed(file, whole, 0, report([row(file, { x: 'passed' })]))).toEqual([])
    expect(stillRed(file, whole, 0, report([row(file, {})]))).toHaveLength(1)
  })
})

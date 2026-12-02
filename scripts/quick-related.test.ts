// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { QUICK_TEST_FILE_BUDGET, hubNotice, nearTests, pickQuickTests, readBudget } from './quick-related.mjs'

const tests = (dir: string, n: number) => Array.from({ length: n }, (_, i) => `${dir}/t${i}.test.ts`)

describe('test:quick 相关单测预算', () => {
  it('预算：默认 100；环境变量覆盖；0 = 不设；写错报错', () => {
    expect(QUICK_TEST_FILE_BUDGET).toBe(100)
    expect(readBudget({})).toBe(100)
    expect(readBudget({ TEST_QUICK_BUDGET: '' })).toBe(100)
    expect(readBudget({ TEST_QUICK_BUDGET: '30' })).toBe(30)
    expect(readBudget({ TEST_QUICK_BUDGET: '0' })).toBe(0)
    expect(() => readBudget({ TEST_QUICK_BUDGET: 'abc' })).toThrow('TEST_QUICK_BUDGET')
    expect(() => readBudget({ TEST_QUICK_BUDGET: '-1' })).toThrow('TEST_QUICK_BUDGET')
  })

  it('没超预算：照旧跑全部相关测试，不算部分', () => {
    const perFile = { 'src/a.ts': tests('src/x', 40), 'src/b.ts': [...tests('src/x', 10), 'src/y/b.test.ts'] }
    const pick = pickQuickTests(perFile, 100)
    expect(pick.partial).toBe(false)
    expect(pick.hubs).toEqual([])
    expect(pick.files).toHaveLength(41) // 两个文件的清单去重后合并
    expect(pick.total).toEqual(pick.files)
  })

  it('预算 0：不设预算，枢纽文件也全跑', () => {
    const pick = pickQuickTests({ 'packages/market/src/wire/dataset.ts': tests('src/x', 340) }, 0)
    expect(pick.partial).toBe(false)
    expect(pick.files).toHaveLength(340)
  })

  it('枢纽文件超预算：只跑同目录与同名测试；没超预算的改动文件照旧跑各自全部相关测试', () => {
    const hub = 'packages/market/src/wire/dataset.ts'
    const hubRelated = [
      ...tests('src/connections', 150),
      'packages/market/src/wire/dataset.test.ts', // 同目录
      'packages/market/src/wire/frames.test.ts', // 同目录
      'packages/market/test/dataset.test.ts', // 同名，在别的目录
    ]
    const normal = 'src/analysis/board.ts'
    const normalRelated = tests('src/analysis', 51)
    const pick = pickQuickTests({ [hub]: hubRelated, [normal]: normalRelated }, 100)
    expect(pick.partial).toBe(true)
    expect(pick.hubs).toEqual([{ file: hub, related: 153, kept: 3 }])
    expect(pick.total).toHaveLength(150 + 3 + 51)
    expect(pick.files).toHaveLength(3 + 51)
    expect(pick.files).toContain('packages/market/src/wire/dataset.test.ts')
    expect(pick.files).toContain('packages/market/test/dataset.test.ts')
    expect(pick.files).not.toContain('src/connections/t0.test.ts')
    expect(pick.files).toEqual(expect.arrayContaining(normalRelated))
  })

  it('刚好等于预算不算超', () => {
    expect(pickQuickTests({ 'src/a.ts': tests('src/x', 100) }, 100).partial).toBe(false)
    expect(pickQuickTests({ 'src/a.ts': tests('src/x', 101) }, 100).partial).toBe(true)
  })

  it('近旁测试：同目录或同名；不同目录且不同名的不算', () => {
    expect(
      nearTests('src/panels/journal/spec.tsx', [
        'src/panels/journal/Journal.test.tsx',
        'src/panels/ledger/spec.test.tsx',
        'src/shell/other.test.ts',
      ]),
    ).toEqual(['src/panels/journal/Journal.test.tsx', 'src/panels/ledger/spec.test.tsx'])
  })

  it('提示行写清枢纽文件、相关数、实际跑的数与全量在哪', () => {
    expect(hubNotice({ file: 'packages/market/src/wire/dataset.ts', related: 340, kept: 3 })).toBe(
      '改动碰到枢纽文件 packages/market/src/wire/dataset.ts（相关 340 个测试文件），只跑了它近旁的 3 个；全量留给 merge:batch 与 CI',
    )
  })
})

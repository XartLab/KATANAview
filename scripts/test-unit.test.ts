// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { nextStep, RERUN_LIMIT } from './test-unit.mjs'

const failed = (count: number) => ({
  testResults: Array.from({ length: count }, (_, i) => ({ name: `/repo/${i}.test.ts`, status: 'failed' })),
})

describe('单测红了怎么办', () => {
  it('第一遍绿就是绿', () => {
    expect(nextStep(0, null)).toEqual({ kind: 'green' })
  })

  it('红的文件不多：只重跑红的，同一个文件只跑一遍', () => {
    const report = {
      testResults: [
        { name: '/repo/b.test.ts', status: 'failed' },
        { name: '/repo/ok.test.ts', status: 'passed' },
        { name: '/repo/a.test.ts', status: 'failed' },
        { name: '/repo/a.test.ts', status: 'failed' },
      ],
    }
    expect(nextStep(1, report)).toEqual({ kind: 'rerun', files: ['/repo/a.test.ts', '/repo/b.test.ts'] })
    expect(nextStep(1, failed(RERUN_LIMIT)).kind).toBe('rerun')
  })

  it('红一大片、进程崩了、报告读不到：直接算红', () => {
    expect(nextStep(1, failed(RERUN_LIMIT + 1)).kind).toBe('red')
    expect(nextStep(1, { testResults: [{ name: '/repo/ok.test.ts', status: 'passed' }] }).kind).toBe('red')
    expect(nextStep(1, null).kind).toBe('red')
  })
})

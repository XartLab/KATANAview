// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { classifyIsolationHazards, computeBlastRadius } from './audit-dev-velocity.mjs'

describe('audit-dev-velocity', () => {
  it('computes transitive test blast radius across reverse import chains', () => {
    const edges = new Map<string, string[]>([
      ['src/core.ts', []],
      ['src/mid.ts', ['src/core.ts']],
      ['src/leaf.ts', ['src/mid.ts']],
      ['src/mid.test.ts', ['src/mid.ts']],
      ['src/leaf.test.ts', ['src/leaf.ts']],
    ])
    const tests = new Set(['src/mid.test.ts', 'src/leaf.test.ts'])
    const ranked = computeBlastRadius(edges, tests)
    // 波及到的测试一样多时，直接引用多的排前面
    expect(ranked[0]).toEqual({ file: 'src/mid.ts', directImporters: 2, reachedTests: 2 })
    expect(ranked[1]).toEqual({ file: 'src/core.ts', directImporters: 1, reachedTests: 2 })
    expect(ranked[2]).toEqual({ file: 'src/leaf.ts', directImporters: 1, reachedTests: 1 })
  })

  it('flags static test-isolation hazards while ignoring comments', () => {
    expect(classifyIsolationHazards('// vi.mock("x")\nexport const pure = 1\n')).toEqual([])
    expect(classifyIsolationHazards('vi.mock("./a"); vi.useFakeTimers(); const x = process.env.PORT')).toEqual([
      'vi.mock',
      'fake-timers',
      'process-env',
    ])
  })
})

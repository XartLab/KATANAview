// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkSteps } from './transform-steps'

describe('checkSteps', () => {
  it('放行八种步骤', () => {
    const steps = [
      { filter: 'datum.x > 1' },
      { filter: { field: 'x', range: [1, 2] } },
      { calculate: 'datum.x * 2', as: 'y' },
      { aggregate: [{ op: 'mean', field: 'y', as: 'avg' }], groupby: ['k'] },
      { window: [{ op: 'lag', field: 'y', as: 'prev' }] },
      { bin: { maxbins: 10 }, field: 'y', as: 'b' },
      { timeUnit: 'day', field: 't', as: 'd' },
      { fold: ['a', 'b'], as: ['key', 'value'] },
      { pivot: 'key', value: 'value', groupby: ['id'] },
    ]
    expect(checkSteps(steps, '/steps')).toEqual([])
  })
  it('拒绝白名单外的步骤并写路径', () => {
    const problems = checkSteps(
      [
        { calculate: 'datum.x', as: 'y' },
        { lookup: 'k', from: {} },
      ],
      '/c/steps',
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('/c/steps/1')
    expect(problems[0]).toContain('lookup')
  })
  it('拒绝白名单外的表达式函数、选择谓词、缺键、多余键', () => {
    expect(checkSteps([{ calculate: 'data("t")', as: 'y' }], '/s')[0]).toContain('/s/0/calculate')
    expect(checkSteps([{ filter: { param: 'brush' } }], '/s')[0]).toContain('选择')
    expect(checkSteps([{ calculate: 'datum.x' }], '/s')[0]).toContain('缺 as')
    expect(checkSteps([{ bin: true, field: 'x', as: 'b', extent: [0, 1] }], '/s')[0]).toContain('/s/0/extent')
  })
  it('不是数组、太多步骤', () => {
    expect(checkSteps({}, '/s')[0]).toContain('数组')
    expect(
      checkSteps(
        Array.from({ length: 21 }, () => ({ filter: 'true' })),
        '/s',
      )[0],
    ).toContain('太多')
  })
})

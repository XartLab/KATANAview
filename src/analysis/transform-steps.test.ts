// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { renderProblem } from '../i18n/problem'
import { checkSteps as checkStepsRaw } from './transform-steps'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

/** 测试比的是源文（Agent 收到的那份）。 */
const checkSteps = (...args: Parameters<typeof checkStepsRaw>) => checkStepsRaw(...args).map(shown)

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

describe('可用步骤的列表随界面语言连接', () => {
  it('中文用「、」，英文用 ", "', async () => {
    const zh = checkSteps([{ lookup: 'k', from: {} }], '/c/steps')[0]
    expect(zh).toContain('filter、calculate')
    try {
      await activateLocale('en')
      const en = checkStepsRaw([{ lookup: 'k', from: {} }], '/c/steps').map((problem) =>
        renderProblem(problem, i18n),
      )[0]
      expect(en).toContain('filter, calculate, aggregate')
      expect(en).not.toContain('、')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkExpression as checkExpressionRaw } from './expression'
import { i18n } from '../i18n/i18n'
import { renderProblem } from '../i18n/problem'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

/** 测试比的是源文（Agent 收到的那份）。 */
const checkExpression = (...args: Parameters<typeof checkExpressionRaw>) => checkExpressionRaw(...args).map(shown)

describe('checkExpression', () => {
  it('放行白名单里的函数、字段、运算与字符串里的括号', () => {
    expect(checkExpression('datum.c / datum.prev - 1')).toEqual([])
    expect(checkExpression('if(isValid(datum.x), round(datum.x * 100) / 100, 0)')).toEqual([])
    expect(checkExpression(`datum.s == 'data(x)' ? year(datetime(2020, 1, 1)) : 0`)).toEqual([])
  })
  it('拒绝白名单外的函数：读别的数据集、取时钟、取随机数', () => {
    expect(checkExpression('data("t")')[0]).toContain('data')
    expect(checkExpression('indata("t", "x", 1) + scale("x", 1)')).toHaveLength(2)
    expect(checkExpression('now()')[0]).toContain('now')
    expect(checkExpression('random()')[0]).toContain('random')
  })
  it('拒绝方法调用', () => {
    expect(checkExpression('datum.x.toFixed(2)')[0]).toContain('.toFixed()')
    expect(checkExpression('Function("return 1")()')[0]).toContain('Function')
  })
})

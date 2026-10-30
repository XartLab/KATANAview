// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { compileText, hasText } from './compile'

describe('运行时译文编译', () => {
  it('纯文本原样，占位符编成 Lingui 的形状', () => {
    expect(compileText('保存')).toEqual(['保存'])
    expect(compileText('共 {n} 项，{0}')).toEqual(['共 ', ['n'], ' 项，', ['0']])
    expect(compileText('{a}{b}')).toEqual([['a'], ['b']])
  })

  it('复数、select、没配对的花括号拒收', () => {
    expect(() => compileText('{n, plural, one {a} other {b}}')).toThrow()
    expect(() => compileText('{ok')).toThrow()
    expect(() => compileText('ok}')).toThrow()
    expect(() => compileText('{}')).toThrow()
  })

  it('空串和空数组算缺译', () => {
    expect(hasText('')).toBe(false)
    expect(hasText([])).toBe(false)
    expect(hasText(undefined)).toBe(false)
    expect(hasText('x')).toBe(true)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 纯 .mjs 脚本，没有类型声明
import { checkCss, checkTsx, run } from './check-shape.mjs'

const selectors = (css: string): string[] => checkCss(css).map((p: { selector: string }) => p.selector)

describe('外形检查', () => {
  it('当前仓库通过', () => {
    expect(run()).toEqual([])
  })

  it('全圆角不过：999px、更大的数、radius-pill', () => {
    expect(selectors('.a { border-radius: 999px; }')).toEqual(['.a'])
    expect(selectors('.a { border-radius: 9999px; }')).toEqual(['.a'])
    expect(selectors('.a { border-radius: var(--radius-pill); }')).toEqual(['.a'])
  })

  it('圆角不小于高度一半的 px 写法也是胶囊', () => {
    expect(selectors('.a { height: 26px; border-radius: 13px; }')).toEqual(['.a'])
    expect(selectors('.a { height: 24px; border-radius: 12px; }')).toEqual(['.a'])
    expect(selectors('.a { height: 26px; border-radius: 6px; }')).toEqual([])
    expect(selectors('.a { height: 6px; border-radius: 3px; }')).toEqual([])
  })

  it('用 radius token 的、50% 的不过问', () => {
    expect(selectors('.a { border-radius: var(--radius-control); }')).toEqual([])
    expect(selectors('.a { border-radius: var(--radius-inner); }')).toEqual([])
    expect(selectors('.a { border-radius: 50%; }')).toEqual([])
  })

  it('规则块里写了「全圆例外：原因」就放行，没写原因不放行', () => {
    expect(selectors('.a { /* 全圆例外：进度条 */ border-radius: 999px; }')).toEqual([])
    expect(selectors('.a { /* 全圆例外： */ border-radius: 999px; }')).toEqual(['.a'])
    expect(selectors('.a { /* 进度条 */ border-radius: 999px; }')).toEqual(['.a'])
  })

  it('注释里写的全圆角不算，@media 里的规则照查', () => {
    expect(selectors('.a { /* border-radius: 999px; */ color: red; }')).toEqual([])
    expect(selectors('@media (min-width: 600px) { .a { border-radius: 999px; } }')).toEqual(['.a'])
  })

  it('组件里 style 对象的全圆角不过', () => {
    expect(checkTsx("const s = { borderRadius: 999 }\nconst t = { borderRadius: '9999px' }")).toEqual([
      { line: 1 },
      { line: 2 },
    ])
    expect(checkTsx("const s = { borderRadius: 'var(--radius-control)' }")).toEqual([])
    expect(checkTsx('const s = { borderRadius: 999 } // 全圆例外：圆点')).toEqual([])
  })
})

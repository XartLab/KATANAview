// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 纯 .mjs 脚本，没有类型声明
import { checkCss, run } from './check-css-invalidation.mjs'

const selectors = (css: string): string[] => checkCss(css).map((p: { selector: string }) => p.selector)

describe('样式失效范围检查', () => {
  it('当前仓库通过', () => {
    expect(run()).toEqual([])
  })

  it(':has() 后面落到 *、:not() 或标签名上不过，落到类名、属性上过', () => {
    expect(selectors('.a:has(.b) > * { flex: 1; }')).toEqual(['.a:has(.b) > *'])
    expect(selectors('.a:has(.b) > span { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a:has(.b) :not(.c) { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a:has(.b) :is(.c, dd > *) { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a:has(.b) > .c, .a:has(.b) [data-x] { flex: 1; }')).toEqual([])
  })

  it('嵌套写法展开了再查', () => {
    expect(selectors('.t { & > .a:has(.b) { gap: 1px; & > div { flex: 1; } } }')).toEqual(['.t > .a:has(.b) > div'])
    expect(selectors('.t { & > .a:has(.b) { gap: 1px; & > .c { flex: 1; } } }')).toEqual([])
  })

  it('挂 :has() 的那一段自己要认得出元素', () => {
    expect(selectors(':has(> .b) { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a div:has(.b) .c { flex: 1; }')).toHaveLength(1)
    expect(selectors('.a > div:has(> .b), .a:has(> * > .b) { flex: 1; }')).toEqual([])
  })

  it('悬停、焦点后面不能落到 * 或 :not() 上', () => {
    expect(selectors('.a:hover > :not(.b) { opacity: 0; }')).toHaveLength(1)
    expect(selectors('.a:not(:hover, :focus-within) > * { opacity: 0; }')).toHaveLength(1)
    expect(selectors('.a:hover > .b, .a:hover svg { opacity: 0; }')).toEqual([])
  })

  it('滚动吸附默认关：写了例外原因的才放行', () => {
    expect(selectors('.a { scroll-snap-type: y proximity; }')).toEqual(['.a'])
    expect(selectors('@media (width > 1px) { .a { scroll-snap-type: x mandatory; } }')).toEqual(['.a'])
    expect(selectors('.a { /* 吸附例外：用户在设置里打开了 */ scroll-snap-type: x mandatory; }')).toEqual([])
    expect(selectors('.a { scroll-snap-type: none; }')).toEqual([])
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 纯 .mjs 脚本，没有类型声明
import { applyAllowlist, checkCss, run } from './check-design-lint.mjs'

const defined = new Set(['--bg-100', '--ink-100', '--alpha-white-5', '--shadow-overlay'])

describe('设计系统静态检查（design-pipeline）', () => {
  it('当前仓库通过', () => {
    expect(run()).toEqual([])
  })

  it('未定义 CSS 变量不通过，运行期变量放行', () => {
    const bad = checkCss('.a { border: 1px solid var(--k-overlay-border); }', defined)
    expect(bad.map((p: { rule: string }) => p.rule)).toEqual(['undefined-token'])
    const ok = checkCss(
      '.a { color: var(--ink-100); max-height: var(--radix-popper-available-height); width: var(--available-width); }',
      defined,
    )
    expect(ok).toEqual([])
  })

  it('裸白色半透明与裸色值不通过，mask-image 放行', () => {
    expect(
      checkCss('.a { background: rgba(255, 255, 255, 0.08); }', defined).map((p: { rule: string }) => p.rule),
    ).toEqual(['raw-white-alpha'])
    expect(checkCss('.a { color: #dbdbdb; }', defined).map((p: { rule: string }) => p.rule)).toEqual(['raw-color'])
    expect(
      checkCss(
        '.a { mask-image: linear-gradient(to right, #000, transparent); background: var(--alpha-white-5); }',
        defined,
      ),
    ).toEqual([])
  })

  it('CJK 禁用 word-break: break-all、禁 transition: all、ellipsis 须配 white-space', () => {
    expect(checkCss('.a { word-break: break-all; }', defined).map((p: { rule: string }) => p.rule)).toEqual([
      'cjk-word-break',
    ])
    expect(checkCss('.a { transition: all 0.2s ease; }', defined).map((p: { rule: string }) => p.rule)).toEqual([
      'transition-all',
    ])
    expect(
      checkCss('.a { overflow: hidden; text-overflow: ellipsis; }', defined).map((p: { rule: string }) => p.rule),
    ).toEqual(['ellipsis-incomplete'])
    expect(checkCss('.a { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }', defined)).toEqual([])
    expect(checkCss('.a { overflow: hidden; text-overflow: ellipsis; -webkit-line-clamp: 2; }', defined)).toEqual([])
  })

  it('禁止对布局几何属性做 transition，放行 transform/opacity 与 border-top-color', () => {
    const rules = (css: string) => checkCss(css, defined).map((p: { rule: string }) => p.rule)
    expect(rules('.a { transition: width 150ms ease; }')).toEqual(['transition-layout'])
    expect(rules('.a { transition-property: height, opacity; }')).toEqual(['transition-layout'])
    expect(rules('.a { transition: transform 150ms ease, opacity 120ms, border-top-color 120ms; }')).toEqual([])
  })

  it('禁止 --radius-* 变量携带写死像素兜底', () => {
    const withRadius = new Set([...defined, '--radius-sm', '--radius-md'])
    expect(
      checkCss('.a { border-radius: var(--radius-sm, 6px); }', withRadius).map((p: { rule: string }) => p.rule),
    ).toEqual(['radius-token-fallback'])
    expect(checkCss('.a { border-radius: var(--radius-sm); }', withRadius)).toEqual([])
  })

  it('allowlist 匹配后过滤，过期条目上报 unused', () => {
    const problems = [{ rule: 'raw-color', file: 'src/a.css', line: 1, text: 'color: #fff', hint: '' }]
    const allow = [
      { rule: 'raw-color', file: 'src/a.css', match: 'color: #fff', reason: 'brand' },
      { rule: 'raw-color', file: 'src/b.css', match: 'color: #000', reason: 'stale' },
    ]
    const { left, unused } = applyAllowlist(problems, allow)
    expect(left).toEqual([])
    expect(unused).toHaveLength(1)
  })

  it('按钮胶囊报错并说用哪个令牌；圆点 50% 放行', () => {
    const [problem] = checkCss('.a { border-radius: var(--radius-pill); }')
    expect(problem).toMatchObject({ rule: 'pill-radius' })
    expect(problem?.hint).toContain('--radius-control')
    expect(checkCss('.b { border-radius: 999px; }')).toHaveLength(1)
    expect(checkCss('.c { border-radius: 50%; }')).toEqual([])
  })
})

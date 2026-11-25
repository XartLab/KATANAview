// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 纯 .mjs 脚本，没有类型声明
import {
  applyAllowlist,
  checkCss,
  checkFamilies,
  checkTextRefs,
  checkTsx,
  declarations,
  run,
} from './check-typography.mjs'

const scale = new Set([0, 2, 4, 6, 8, 12, 16, 20, 24])

describe('排版检查', () => {
  it('当前仓库通过', () => {
    expect(run()).toEqual([])
  })

  it('数字字号不过', () => {
    expect(checkCss('.a { font-size: 12px; }', scale).map((p: { rule: string }) => p.rule)).toEqual(['font-size'])
    expect(
      checkCss('.a { font: 500 12px/16px var(--font-sans); }', scale).map((p: { rule: string }) => p.rule),
    ).toContain('font-size')
    expect(
      checkCss('.a { font-size: var(--text-data-size); font: var(--text-data) var(--font-sans); }', scale),
    ).toEqual([])
  })

  it('字面字体族不过，@font-face 里的除外', () => {
    expect(checkCss(".a { font-family: 'Inter', sans-serif; }", scale).map((p: { rule: string }) => p.rule)).toEqual([
      'font-family',
    ])
    expect(checkCss('.a { font-family: var(--font-sans); }', scale)).toEqual([])
    expect(checkCss("@font-face { font-family: 'Inter'; src: url(x.woff2); }", scale)).toEqual([])
  })

  it('不在刻度上的间距不过，负的刻度值可以', () => {
    expect(checkCss('.a { padding: 0 13px; }', scale).map((p: { rule: string }) => p.rule)).toEqual(['spacing'])
    expect(checkCss('.a { gap: 5px; margin: -4px 0 0 var(--space-2); padding: 8px 12px; }', scale).length).toBe(1)
    expect(checkCss('.a { width: 13px; top: 13px; }', scale)).toEqual([])
  })

  it('组件里的字面值不过', () => {
    expect(checkTsx('<div style={{ fontSize: 12 }} />', scale).length).toBe(1)
    expect(checkTsx("<div style={{ fontFamily: 'Inter' }} />", scale).length).toBe(1)
    expect(checkTsx('ctx.font = `${size}px sans-serif`', scale)).toEqual([])
    expect(checkTsx('<div style={{ padding: 13 }} />', scale).length).toBe(1)
    expect(checkTsx('<div style={{ padding: 8 }} />', scale)).toEqual([])
  })

  it('字体角色：没登记、放错地方、没人用都不过', () => {
    const families = {
      sans: { role: '正文', where: ['src/'] },
      lcd: { role: '读数', where: ['src/ui/'] },
      seg: { role: '预留', where: ['src/ui/'], reserved: true },
      dead: { role: '没人用', where: ['src/'] },
    }
    const usages = [
      { file: 'src/a.css', name: 'sans', line: 1 },
      { file: 'src/panels/b.css', name: 'lcd', line: 2 },
      { file: 'src/a.css', name: 'ghost', line: 3 },
    ]
    const hints = checkFamilies(families, usages).map((p: { text: string }) => p.text)
    expect(hints).toEqual(['--font-lcd', '--font-ghost', 'font-dead'])
  })

  it('组件库自己的件引用的角色算有人用，不报「没人引用」', () => {
    const families = { num: { role: '数字', where: ['src/'] }, dead: { role: '没人用', where: ['src/'] } }
    const hints = checkFamilies(families, [], new Set(['num'])).map((p: { text: string }) => p.text)
    expect(hints).toEqual(['font-dead'])
  })

  it('档位引用要在字号表里', () => {
    const tiers = [{ name: 'data' }, { name: 'display', tracking: '0.1em' }]
    expect(checkTextRefs('a: var(--text-data) var(--text-display-tracking)', tiers)).toEqual([])
    expect(checkTextRefs('a: var(--text-huge)', tiers).length).toBe(1)
    expect(checkTextRefs('a: var(--text-data-tracking)', tiers).length).toBe(1)
  })

  it('例外清单：对上的放行，对不上的报过期', () => {
    const problems = [{ rule: 'spacing', file: 'a.css', text: 'margin: -1px' }]
    const allow = [
      { rule: 'spacing', file: 'a.css', match: 'margin: -1px', reason: 'x' },
      { rule: 'spacing', file: 'b.css', match: 'gone', reason: 'y' },
    ]
    const { left, unused } = applyAllowlist(problems, allow)
    expect(left).toEqual([])
    expect(unused.map((e: { file: string }) => e.file)).toEqual(['b.css'])
  })

  it('拆声明时忽略注释，行号对得上', () => {
    const found = declarations('/* font-size: 9px */\n.a {\n  color: red;\n  font-size: 9px;\n}')
    expect(found.map((d: { prop: string; line: number }) => [d.prop, d.line])).toEqual([
      ['color', 3],
      ['font-size', 4],
    ])
  })
})

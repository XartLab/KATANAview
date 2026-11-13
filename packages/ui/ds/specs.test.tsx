// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import * as base from '../src/index'
import * as quant from '../src/quant'
import { renderPreviewBody, specs } from './specs'

const owns = (name: string, patterns: readonly string[]) =>
  patterns.some((pattern) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern))

// 包有两个组件出口：@katanaview/ui 与 @katanaview/ui/quant。
const ui = { ...base, ...quant }

describe('设计系统包的件', () => {
  it('包出口里每个件（大写开头的导出）都归某个 spec 管：新加了件不进设计系统包就红', () => {
    const exported = Object.keys(ui).filter((name) => /^[A-Z][a-z]/.test(name))
    const orphans = exported.filter((name) => !specs.some((spec) => owns(name, spec.owns)))
    expect(orphans).toEqual([])
  })

  it('每个 spec 管的名字都真在出口里（改名删件后不留死条目）', () => {
    const exported = Object.keys(ui)
    for (const spec of specs) {
      for (const pattern of spec.owns) {
        expect(
          exported.some((name) => owns(name, [pattern])),
          `${spec.name} 的 ${pattern}`,
        ).toBe(true)
      }
    }
  })

  it('名字不重复；预览有内容，没有裸色值与写死的字体族（用 token）', () => {
    expect(new Set(specs.map((s) => s.name)).size).toBe(specs.length)
    for (const spec of specs) {
      expect(spec.preview.length, spec.name).toBeGreaterThan(0)
      const html = renderPreviewBody(spec)
      // 类名里的任意值（shadow-[…rgba(…)]）由 bundle.css 管；这里查预览自己写的 style 属性。
      const styles = [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1]).join(';')
      expect(styles, spec.name).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|font-family/)
      expect(html.startsWith('<!doctype html>')).toBe(true)
    }
  })
})

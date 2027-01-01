// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// 全站浮层叠放次序收口守卫（S3，#3783）：
// 浮层与顶层 z-index（>= 10）只能定义在 src/styles/layers.css，其余样式文件一律通过 var(--kc-z-*) 引用，
// 不再散落硬编码数值或行内 zIndex。
// 例外：src/styles/shell.css 中 3 处与在途 PR #3652 重叠，等其合并后在 S5 收口。
const SRC_ROOT = join(import.meta.dirname, '..')
const ALLOW_RAW_HIGH_Z = new Set(['styles/layers.css', 'styles/shell.css'])

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (
      (entry.name.endsWith('.css') || entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    )
      out.push(full)
  }
  return out
}

describe('浮层叠放次序唯一入口（layers.css）', () => {
  it('layers.css 定义的层级 token 严格递增', () => {
    const css = readFileSync(join(import.meta.dirname, 'layers.css'), 'utf8')
    const values = new Map<string, number>()
    for (const match of css.matchAll(/(--kc-z-[a-z-]+)\s*:\s*(\d+)/g)) {
      values.set(match[1], Number(match[2]))
    }
    const order = [
      '--kc-z-topbar-pop',
      '--kc-z-tour-ring',
      '--kc-z-overlay',
      '--kc-z-drag',
      '--kc-z-banner',
      '--kc-z-skip-link',
    ]
    for (const name of order) expect(values.has(name)).toBe(true)
    for (let i = 1; i < order.length; i += 1) {
      expect(values.get(order[i])!).toBeGreaterThan(values.get(order[i - 1])!)
    }
  })

  it('除 layers.css 与待合并的 shell.css 外，src/ 中不存在硬编码的高层级 z-index（>= 10）或行内 zIndex', () => {
    const violations: string[] = []
    for (const file of walk(SRC_ROOT)) {
      const rel = relative(SRC_ROOT, file).replaceAll('\\', '/')
      if (ALLOW_RAW_HIGH_Z.has(rel)) continue
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/(?:z-index|zIndex)\s*:\s*(\d+)/g)) {
        if (Number(match[1]) >= 10) violations.push(`${rel}: ${match[0]}`)
      }
    }
    expect(violations).toEqual([])
  })
})

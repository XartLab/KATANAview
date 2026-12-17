// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// ink-400 是装饰层（分隔线、刻度线、禁用态），对底色不到 4.5:1，不当文字色（#473，来自 #470 的 P-01）。
// 守住：样式表里 `color: var(--ink-400)` 只许出现在禁用态的选择器上（禁用态不要求对比度，WCAG 1.4.3 的例外）。

const DISABLED = /\[aria-disabled|\[data-disabled|\[data-unavailable|\.is-off|:disabled/

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return cssFiles(path)
    return name.endsWith('.css') ? [path] : []
  })
}

describe('ink-400 不当文字色', () => {
  it('`color: var(--ink-400)` 只在禁用态的规则里', () => {
    const offenders: string[] = []
    for (const file of cssFiles('src')) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/(^|[;\s])color:\s*var\(--ink-400\)/.test(body!) && !DISABLED.test(selector!))
          offenders.push(`${file}: ${selector!.trim().replace(/\s+/g, ' ')}`)
      }
    }
    expect(offenders).toEqual([])
  })
})

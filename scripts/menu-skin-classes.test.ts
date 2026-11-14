// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 菜单、弹层、对话框的皮肤搬进了 @katana-ui/react（#1797）：k-pop*、k-dlg-backdrop 这些类名现在只是包里的钩子，规则不在 src/ 里。
// 应用代码在 className 里手写它们，元素就没有样式（#1849 审查：ChartBody 的 k-pop-group 小标题实测 13px 400、没有内边距）。
// 要小标题 / 分隔线 / 菜单行，用包里的 DropdownMenuLabel 等件。
// 白名单：k-dlg-head / -body / -foot / -meta 在 @katana-ui/react 的 src/theme/dialog.css 里有规则，是手写对话框内容的排版类，应用里几十处在用，允许。
// 钩子用途（CSS 选择器、e2e 的 locator）不在 className 里，不扫。

const SRC = fileURLToPath(new URL('../src/', import.meta.url))
const FORBIDDEN = /\b(?:k-pop(?:-[a-z]+)*|k-dlg-backdrop|kc-menu-positioner)\b/

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

describe('菜单皮肤类名守卫', () => {
  it('src/ 里的代码不手写已搬进组件层的皮肤类名', () => {
    const hits: string[] = []
    const files = walk(SRC).filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file))
    expect(files.length).toBeGreaterThan(100)
    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, index) => {
        const stripped = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')
        if (/^\s*\*/.test(line)) return
        // 只看字符串字面量里的类名。
        for (const literal of stripped.match(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g) ?? []) {
          const hit = literal.match(FORBIDDEN)
          if (hit) hits.push(`${relative(SRC, file)}:${index + 1} ${hit[0]}`)
        }
      })
    }
    expect(hits).toEqual([])
  })

  it('守卫抓得到违规写法', () => {
    const sample = '<div className="k-pop-group">标题</div>'
    expect([...(sample.match(/"[^"\n]*"/g) ?? [])].some((literal) => FORBIDDEN.test(literal))).toBe(true)
  })
})

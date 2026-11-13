// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 菜单结构的规矩（#1832，用户 2026-11-13 定，见 decisions.md）：菜单最多两层（一层二级菜单），二级箭头全应用统一用 SubmenuArrow。
// 这里扫源码：手写菜单里 SubmenuRoot 不嵌套；不再有手写的文字 › 箭头。数据驱动的菜单（MenuEntries 的 submenu 项）
// 的层数在各自的单测里按数据断言（chart/context-menu.test.ts），面板目录平铺的结构在 catalog.test.ts。

const SRC = fileURLToPath(new URL('../src/', import.meta.url))

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

const sources = walk(SRC)
  .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
  .map((path) => ({ file: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

/** 一个文件里 SubmenuRoot 最深嵌了几层（Menu.SubmenuRoot 与 ContextMenu.SubmenuRoot 都算）。 */
export function submenuDepth(text: string): number {
  let depth = 0
  let max = 0
  for (const match of text.matchAll(/<(\/?)(?:Menu|ContextMenu)\.SubmenuRoot\b/g)) {
    depth += match[1] ? -1 : 1
    max = Math.max(max, depth)
  }
  return max
}

describe('菜单最多两层', () => {
  it('扫得到手写的二级菜单（防止目录搬走后扫了个空）', () => {
    expect(sources.filter(({ text }) => submenuDepth(text) > 0).length).toBeGreaterThanOrEqual(4)
  })

  it('src 里没有 SubmenuRoot 嵌套超过一层', () => {
    const nested = sources.filter(({ text }) => submenuDepth(text) > 1).map(({ file }) => file)
    expect(nested).toEqual([])
  })

  it('扫描函数认得出嵌套（临时改回三层会红）', () => {
    const three =
      '<Menu.SubmenuRoot><Menu.SubmenuRoot><Menu.SubmenuRoot></Menu.SubmenuRoot></Menu.SubmenuRoot></Menu.SubmenuRoot>'
    expect(submenuDepth(three)).toBe(3)
    expect(
      submenuDepth('<Menu.SubmenuRoot></Menu.SubmenuRoot><ContextMenu.SubmenuRoot></ContextMenu.SubmenuRoot>'),
    ).toBe(1)
  })

  it('面板目录是平铺列表，不再用二级菜单', () => {
    const catalog = sources.find(({ file }) => file === 'panels/CatalogItems.tsx')
    expect(catalog).toBeDefined()
    expect(catalog!.text).not.toMatch(/<(?:Context)?Menu.Submenu/)
  })
})

describe('二级箭头', () => {
  it('手写菜单里没有文字 › 当箭头（统一用 SubmenuArrow）', () => {
    const text = sources.filter(({ text }) => /aria-hidden="true">\s*›\s*</.test(text)).map(({ file }) => file)
    expect(text).toEqual([])
  })

  it('每个二级触发器都配了 SubmenuArrow、统一的位置与悬停常量', () => {
    const missing = sources
      .filter(({ text }) => /\.SubmenuTrigger\b/.test(text))
      .filter(
        ({ text }) =>
          !text.includes('SubmenuArrow') || !text.includes('SUBMENU_TRIGGER') || !text.includes('SUBMENU_POSITIONER'),
      )
      .map(({ file }) => file)
    expect(missing).toEqual([])
  })
})

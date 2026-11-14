// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 菜单结构的规矩（#1832，用户 2026-11-13 定，见 decisions.md）：菜单最多两层（一层二级菜单）。二级箭头、位置、悬停延时内建在
// @katana-ui/react 的下拉菜单与右键菜单里（#1797），调用方不再传。这里扫源码：手写菜单里 DropdownMenuSub / ContextMenuSub 不嵌套；
// 不再有手写的文字 › 箭头；二级菜单的位置不在调用方改。数据驱动的菜单（MenuEntries 的 submenu 项）的层数在各自的单测里按数据断言
// （chart/context-menu.test.ts），面板目录平铺的结构在 catalog.test.ts。

const SRC = fileURLToPath(new URL('../src/', import.meta.url))
// 包的件源码：从它的主出口（lib/index.js）旁边的 src/ 找（git 依赖装进 node_modules，路径不能写死）。
const PRIMITIVES = join(dirname(createRequire(import.meta.url).resolve('@katana-ui/react')), '../src/primitives')

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

const sources = walk(SRC)
  .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
  .map((path) => ({ file: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

/** 一个文件里二级菜单最深嵌了几层（DropdownMenuSub 与 ContextMenuSub 都算）。 */
export function submenuDepth(text: string): number {
  let depth = 0
  let max = 0
  for (const match of text.matchAll(/<(\/?)(?:DropdownMenu|ContextMenu)Sub(?=[\s>])/g)) {
    depth += match[1] ? -1 : 1
    max = Math.max(max, depth)
  }
  return max
}

describe('菜单最多两层', () => {
  it('扫得到手写的二级菜单（防止目录搬走后扫了个空）', () => {
    expect(sources.filter(({ text }) => submenuDepth(text) > 0).length).toBeGreaterThanOrEqual(4)
  })

  it('src 里没有二级菜单嵌套超过一层', () => {
    const nested = sources.filter(({ text }) => submenuDepth(text) > 1).map(({ file }) => file)
    expect(nested).toEqual([])
  })

  it('扫描函数认得出嵌套（临时改回三层会红）', () => {
    const three =
      '<DropdownMenuSub><DropdownMenuSub><DropdownMenuSub></DropdownMenuSub></DropdownMenuSub></DropdownMenuSub>'
    expect(submenuDepth(three)).toBe(3)
    expect(submenuDepth('<DropdownMenuSub></DropdownMenuSub><ContextMenuSub></ContextMenuSub>')).toBe(1)
  })

  it('面板目录是平铺列表，不再用二级菜单', () => {
    const catalog = sources.find(({ file }) => file === 'panels/CatalogItems.tsx')
    expect(catalog).toBeDefined()
    expect(catalog!.text).not.toMatch(/<(?:DropdownMenu|ContextMenu)Sub/)
  })
})

describe('二级箭头与位置', () => {
  it('手写菜单里没有文字 › 当箭头', () => {
    const text = sources.filter(({ text }) => /aria-hidden="true">\s*›\s*</.test(text)).map(({ file }) => file)
    expect(text).toEqual([])
  })

  it('调用方不改二级菜单的位置', () => {
    const overrides = sources
      .filter(({ text }) => /<(?:DropdownMenu|ContextMenu)SubContent[^>]*(?:alignOffset|sideOffset)=/.test(text))
      .map(({ file }) => file)
    expect(overrides).toEqual([])
  })

  it('下拉菜单与右键菜单的二级触发器都带箭头，二级内容用统一的偏移', () => {
    for (const name of ['dropdown-menu', 'context-menu']) {
      const text = readFileSync(join(PRIMITIVES, `${name}.tsx`), 'utf8')
      expect(text, name).toContain('<SubmenuArrow />')
      expect(text, name).toContain('SUBMENU_ALIGN_OFFSET')
      expect(text, name).toContain('SUBMENU_SIDE_OFFSET')
    }
  })
})

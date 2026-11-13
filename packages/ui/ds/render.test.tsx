// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cardGroup, componentReadme, folderName, pages, renderPreviewBody } from './render'

describe('设计系统包的件（读文档站的页数据）', () => {
  it('每页一个件：文件夹名不重复，分组存在，卡片高度是正数', () => {
    expect(new Set(pages.map((page) => folderName(page.id))).size).toBe(pages.length)
    for (const page of pages) {
      expect(cardGroup(page), page.id).toMatch(/^[A-Z][a-zA-Z]+$/)
      expect(page.cardHeight, page.id).toBeGreaterThan(0)
    }
  })

  it('README 以件名与说明开头，写了属性与组成', () => {
    for (const page of pages) {
      const readme = componentReadme(page)
      expect(readme.startsWith(`# ${folderName(page.id)}\n\n${page.summary}\n`), page.id).toBe(true)
      expect(readme).toContain('## Provide')
      expect(readme).toContain('## Composition')
    }
  })

  it('预览有内容，style 属性里没有裸色值与写死的字体族（用 token）', () => {
    for (const page of pages) {
      const html = renderPreviewBody(page)
      expect(html.startsWith('<!doctype html>'), page.id).toBe(true)
      expect(html.length, page.id).toBeGreaterThan(300)
      const styles = [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1]).join(';')
      expect(styles, page.id).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|font-family/)
    }
  })
})

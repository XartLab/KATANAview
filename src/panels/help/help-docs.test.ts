// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { docHeadings, renderDoc } from '../../ui/Markdown'
import { HELP_DOCS, helpTitle, isHelpDoc, loadHelpDoc, resolveHelpLink } from './help-docs'

// 每篇用户文档都能渲染，锚点跟文档里的标题一一对应（#1462）。链接的合法性由 pnpm lint:docs 管，这里钉的是「应用里认得的跟它认得的一致」。

const files = readdirSync(new URL('../../../docs/user/', import.meta.url)).filter((name) => name.endsWith('.md'))
const texts = new Map<string, string>()
const text = (name: string) => texts.get(name)!

describe('随应用打包的用户文档', () => {
  it('docs/user/ 下的每一篇都打进来了，上手排第一', async () => {
    expect([...HELP_DOCS].sort()).toEqual(files.map((name) => name.slice(0, -3)).sort())
    expect(HELP_DOCS[0]).toBe('getting-started')
    for (const name of HELP_DOCS) texts.set(name, await loadHelpDoc(name))
  })

  it('每一篇都能渲染：有第一个 # 标题，每个标题都带锚点，锚点互不重复', () => {
    for (const name of HELP_DOCS) {
      const html = renderDoc(text(name), (href) => resolveHelpLink(name, href))
      expect(html, name).toContain('<h1 data-anchor=')
      expect(helpTitle(name, text(name)), name).not.toBe(name)
      const anchors = docHeadings(text(name)).map((heading) => heading.anchor)
      expect(anchors.length, name).toBeGreaterThan(1)
      expect(anchors.every(Boolean), name).toBe(true)
      expect(new Set(anchors).size, name).toBe(anchors.length)
      expect(anchors.length, name).toBe((html.match(/<h[1-6] data-anchor=/g) ?? []).length)
    }
  })

  it('文档里指到打包文档的链接，锚点都在目标文档的标题里；指到没打包的地方的不留链接', () => {
    let checked = 0
    for (const name of HELP_DOCS) {
      const html = renderDoc(text(name), (href) => resolveHelpLink(name, href))
      expect(html, name).not.toMatch(/href="(\.\.?\/|[a-z0-9-]+\.md)/)
      for (const [, address] of html.matchAll(/data-target="([^"]*)"/g)) {
        const [doc, anchor = ''] = address.slice('help:'.length).split('#')
        expect(isHelpDoc(doc), `${name} → ${address}`).toBe(true)
        if (anchor === '') continue
        const wanted = anchor.replaceAll('&amp;', '&')
        expect(
          docHeadings(text(doc)).map((heading) => heading.anchor),
          `${name} → ${address}`,
        ).toContain(wanted)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(5)
  })

  it('指到开发者文档、仓库文件的相对链接只留文字', () => {
    const html = renderDoc(
      '见[决策记录](../architecture/adr/0011.md)与[说明](../../THIRD_PARTY_NOTICES.md)。',
      (href) => resolveHelpLink('getting-started', href),
    )
    expect(html).toBe('<p>见决策记录与说明。</p>\n')
  })

  it('链接解析：同篇的 #锚点、./x.md#锚点、编码过的中文锚点；不认识的文档不跳', () => {
    expect(resolveHelpLink('screener', '#筛选')).toBe('help:screener#筛选')
    expect(resolveHelpLink('screener', '#%E7%AD%9B%E9%80%89')).toBe('help:screener#筛选')
    expect(resolveHelpLink('screener', './getting-started.md#主菜单')).toBe('help:getting-started#主菜单')
    expect(resolveHelpLink('screener', 'getting-started.md')).toBe('help:getting-started')
    expect(resolveHelpLink('screener', 'nope.md')).toBeNull()
    expect(resolveHelpLink('screener', '../x.md')).toBeNull()
    expect(resolveHelpLink('screener', '#%E0%A4%A')).toBeNull()
  })
})

describe('锚点规则：GitHub 的 slug（跟 remark-validate-links 同一个库）', () => {
  const anchors = (markdown: string) => docHeadings(markdown).map((heading) => heading.anchor)

  it('小写、空格变连字符、去标点、保留中文；行内代码、强调、链接只取文字', () => {
    expect(anchors('# 看 Logs\n## 主菜单\n## A & B\n## `pnpm dev:all` 一起起\n## **粗**与[链接](x.md)')).toEqual([
      '看-logs',
      '主菜单',
      'a--b',
      'pnpm-devall-一起起',
      '粗与链接',
    ])
  })

  it('重名的标题依次加 -1、-2，跟 GitHub 一样', () => {
    expect(anchors('## 设置\n## 设置\n## 设置')).toEqual(['设置', '设置-1', '设置-2'])
  })
})

describe('英文节选（docs/user/en/）', () => {
  it('节选里有的地方读英文；别处带中文锚点的链接读中文全文，落到那一节（#3327）', async () => {
    const full = await loadHelpDoc('engine')
    try {
      await activateLocale('en')
      const excerpt = await loadHelpDoc('engine')
      expect(excerpt).not.toBe(full)
      expect(await loadHelpDoc('engine', 'how-to-start')).toBe(excerpt)
      for (const anchor of ['运行中却没有成交', '怎么建一个策略实例', '怎么启动']) {
        expect(docHeadings(full).map((heading) => heading.anchor)).toContain(anchor)
        expect(await loadHelpDoc('engine', anchor)).toBe(full)
      }
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

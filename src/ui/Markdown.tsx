// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import GithubSlugger from 'github-slugger'
import MarkdownIt from 'markdown-it'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// Agent 回话的 Markdown（#181）。照 OpenAlgo 的 Agent 与 OpenAlice 的做法，挡掉两条把数据带出去的路（2026-10-09/10 读自其源码）：
// - 不渲染 HTML（html: false，原样当字写出来）；
// - 不画图片：图片会去取一个模型选的地址，只写成「[图片：说明]」；
// - 链接只认 http(s)，在新标签页打开，不带来源。
// - 角标的位置（#1069）：调用方把脚注换成「私有区字符 + 序号 + 私有区字符」的占位符，这里在对应位置留一个空槽，
//   槽里画调用方给的节点（slots[序号]）。序号超出 slots 的占位符当普通字写出来；模型自己写的占位符只会指到调用方给的节点。
// 用户自己的话不走这里：原样写、保留换行（照 OpenAlice）。

// 帮助文档（#1462）用同一套渲染，只多三样（docs 模式，另起一个实例，Agent 的那个不变）：
// - 标题带 data-anchor：用 GitHub 的规则（github-slugger，跟 pnpm lint:docs 的 remark-validate-links 同一个库）从标题文字生成，同一篇里重名加 -1、-2；
// - 相对链接交给调用方认：认得的写成 href="#" + data-target（点了由 onOpen 处理，不跳页），不认得的（指到没打包的开发者文档）只留文字，不留死链；
// - 仍不渲染 HTML、不画图片，外链仍只认 http(s)、新标签页打开。

type DocEnv = { slots?: number; resolveLink?: (href: string) => string | null; dropClose?: boolean }

const isRelative = (url: string) => !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith('//')

const SLOT = /\uE000(\d{1,3})\uE001/

function createMd(docs: boolean) {
  const md = new MarkdownIt({ html: false, linkify: !docs, breaks: true })
  md.validateLink = (url) => /^https?:\/\//i.test(url.trim()) || (docs && isRelative(url.trim()))
  md.renderer.rules.image = (tokens, idx) => {
    const alt = tokens[idx].children?.map((child) => child.content).join('') ?? ''
    // 先翻整句、再整句转义：译文可以来自用户导入的语言包（翻译页），不能让它把 HTML 带进 innerHTML。
    const label = alt ? t`图片：${alt}` : t`图片`
    return `<span class="k-md-image">[${md.utils.escapeHtml(label)}]</span>`
  }
  const defaultLink =
    md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, rawEnv, self) => {
    const env = rawEnv as DocEnv
    const href = String(tokens[idx].attrGet('href') ?? '')
    if (docs && isRelative(href)) {
      const target = env.resolveLink?.(href) ?? null
      if (target === null) {
        env.dropClose = true
        return ''
      }
      tokens[idx].attrSet('href', '#')
      tokens[idx].attrSet('data-target', target)
      return defaultLink(tokens, idx, options, env, self)
    }
    tokens[idx].attrSet('target', '_blank')
    tokens[idx].attrSet('rel', 'noopener noreferrer')
    return defaultLink(tokens, idx, options, env, self)
  }
  const defaultClose =
    md.renderer.rules.link_close ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_close = (tokens, idx, options, rawEnv, self) => {
    const env = rawEnv as DocEnv
    if (!env.dropClose) return defaultClose(tokens, idx, options, env, self)
    env.dropClose = false
    return ''
  }
  // 行内解析完以后，把文字里的占位符拆成槽记号；放在 core 阶段是因为私有区字符不是行内规则的终止符，行内规则抢不到它。
  md.core.ruler.after('inline', 'kc_slot', (state) => {
    const slots = (state.env as { slots?: number }).slots ?? 0
    for (const block of state.tokens) {
      if (block.type !== 'inline' || !block.children) continue
      const children: typeof block.children = []
      for (const child of block.children) {
        if (child.type !== 'text' || !SLOT.test(child.content)) {
          children.push(child)
          continue
        }
        for (const [i, part] of child.content.split(new RegExp(SLOT.source, 'g')).entries()) {
          if (i % 2 === 0) {
            if (!part) continue
            const text = new state.Token('text', '', 0)
            text.content = part
            children.push(text)
          } else if (Number(part) < slots) {
            const slot = new state.Token('kc_slot', '', 0)
            slot.content = part
            children.push(slot)
          }
        }
      }
      block.children = children
    }
  })
  md.renderer.rules.kc_slot = (tokens, idx) => `<span class="k-md-slot" data-slot="${tokens[idx].content}"></span>`
  if (docs) {
    md.core.ruler.push('kc_anchor', (state) => {
      const slugger = new GithubSlugger()
      for (const [i, token] of state.tokens.entries())
        if (token.type === 'heading_open') token.attrSet('data-anchor', slugger.slug(inlineText(state.tokens[i + 1])))
    })
  }
  return md
}

/** 标题的纯文字：跟 mdast-util-to-string 一样，只取文字、行内代码与图片的说明，不带强调、链接的标记。 */
const inlineText = (inline: { children?: { type: string; content: string }[] | null } | undefined): string =>
  (inline?.children ?? [])
    .filter((child) => child.type === 'text' || child.type === 'code_inline' || child.type === 'image')
    .map((child) => child.content)
    .join('')

const md = createMd(false)
const docsMd = createMd(true)

/** 把 Markdown 写成 HTML 字符串（测试与组件共用）；slots 是槽的个数。 */
export const renderMarkdown = (text: string, slots = 0): string => md.render(text, { slots })

/**
 * 把一篇帮助文档写成 HTML。resolveLink 收到文档里相对链接的原样（地址已被 markdown-it 做过百分号编码），
 * 返回点了以后要交给 onOpen 的目标；返回 null 表示指到没打包的地方，只留文字。
 */
export const renderDoc = (text: string, resolveLink: (href: string) => string | null): string =>
  docsMd.render(text, { resolveLink })

/** 一篇文档里的标题与它们的锚点（跟 renderDoc 里 data-anchor 同一套）。 */
export function docHeadings(text: string): { level: number; text: string; anchor: string }[] {
  const tokens = docsMd.parse(text, {})
  return tokens.flatMap((token, i) =>
    token.type === 'heading_open'
      ? [
          {
            level: Number(token.tag.slice(1)),
            text: inlineText(tokens[i + 1]),
            anchor: String(token.attrGet('data-anchor') ?? ''),
          },
        ]
      : [],
  )
}

export function Markdown({
  text,
  className,
  slots,
  resolveLink,
  onOpenLink,
}: {
  text: string
  className?: string
  /** 文字里占位符的位置画什么（序号对应）。 */
  slots?: readonly ReactNode[]
  /** 给了就是帮助文档（标题带锚点，相对链接由它认，见 renderDoc），没有就是 Agent 的话。要稳定的引用，换了就重画。 */
  resolveLink?: (href: string) => string | null
  /** 点了 resolveLink 认得的链接（不跳页），收到它返回的目标。 */
  onOpenLink?: (target: string) => void
}) {
  const html = useMemo(
    () => (resolveLink ? renderDoc(text, resolveLink) : renderMarkdown(text, slots?.length ?? 0)),
    [text, slots?.length, resolveLink],
  )
  const root = useRef<HTMLDivElement>(null)
  const open = useEffectEvent((target: string) => onOpenLink?.(target))
  useEffect(() => {
    const node = root.current
    if (!node || !resolveLink) return
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-target]') : null
      if (!link || !node.contains(link)) return
      event.preventDefault()
      open(link.dataset.target ?? '')
    }
    node.addEventListener('click', onClick)
    return () => node.removeEventListener('click', onClick)
  }, [resolveLink])
  /** 槽是 innerHTML 写进去的，只有提交以后才量得到；html 换了重量一遍。 */
  const [found, setFound] = useState<{ html: string; nodes: readonly Element[] }>({ html: '', nodes: [] })
  useLayoutEffect(() => {
    setFound({ html, nodes: root.current ? [...root.current.querySelectorAll('.k-md-slot')] : [] })
  }, [html])
  return (
    <>
      <div
        ref={root}
        className={`k-md${className ? ` ${className}` : ''}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {found.html === html &&
        found.nodes.map((node) => createPortal(slots?.[Number((node as HTMLElement).dataset.slot)], node))}
    </>
  )
}

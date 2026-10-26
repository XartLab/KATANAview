// SPDX-License-Identifier: AGPL-3.0-only
import MarkdownIt from 'markdown-it'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// Agent 回话的 Markdown（#181）。照 OpenAlgo 的 Agent 与 OpenAlice 的做法，挡掉两条把数据带出去的路（2026-10-09/10 读自其源码）：
// - 不渲染 HTML（html: false，原样当字写出来）；
// - 不画图片：图片会去取一个模型选的地址，只写成「[图片：说明]」；
// - 链接只认 http(s)，在新标签页打开，不带来源。
// - 角标的位置（#1069）：调用方把脚注换成「私有区字符 + 序号 + 私有区字符」的占位符，这里在对应位置留一个空槽，
//   槽里画调用方给的节点（slots[序号]）。序号超出 slots 的占位符当普通字写出来；模型自己写的占位符只会指到调用方给的节点。
// 用户自己的话不走这里：原样写、保留换行（照 OpenAlice）。

const md = new MarkdownIt({ html: false, linkify: true, breaks: true })
md.validateLink = (url) => /^https?:\/\//i.test(url.trim())
md.renderer.rules.image = (tokens, idx) => {
  const alt = tokens[idx].children?.map((child) => child.content).join('') ?? ''
  return `<span class="k-md-image">[图片${alt ? `：${md.utils.escapeHtml(alt)}` : ''}]</span>`
}
const defaultLink =
  md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank')
  tokens[idx].attrSet('rel', 'noopener noreferrer')
  return defaultLink(tokens, idx, options, env, self)
}

const SLOT = /\uE000(\d{1,3})\uE001/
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

/** 把 Markdown 写成 HTML 字符串（测试与组件共用）；slots 是槽的个数。 */
export const renderMarkdown = (text: string, slots = 0): string => md.render(text, { slots })

export function Markdown({
  text,
  className,
  slots,
}: {
  text: string
  className?: string
  /** 文字里占位符的位置画什么（序号对应）。 */
  slots?: readonly ReactNode[]
}) {
  const html = useMemo(() => renderMarkdown(text, slots?.length ?? 0), [text, slots?.length])
  const root = useRef<HTMLDivElement>(null)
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

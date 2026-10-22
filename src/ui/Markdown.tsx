// SPDX-License-Identifier: AGPL-3.0-only
import MarkdownIt from 'markdown-it'
import { useMemo } from 'react'

// Agent 回话的 Markdown（#181）。照 OpenAlgo 的 Agent 与 OpenAlice 的做法，挡掉两条把数据带出去的路（2026-10-09/10 读自其源码）：
// - 不渲染 HTML（html: false，原样当字写出来）；
// - 不画图片：图片会去取一个模型选的地址，只写成「[图片：说明]」；
// - 链接只认 http(s)，在新标签页打开，不带来源。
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

/** 把 Markdown 写成 HTML 字符串（测试与组件共用）。 */
export const renderMarkdown = (text: string): string => md.render(text)

export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(text), [text])
  return <div className={`k-md${className ? ` ${className}` : ''}`} dangerouslySetInnerHTML={{ __html: html }} />
}

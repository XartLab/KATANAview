// SPDX-License-Identifier: AGPL-3.0-only
import type { InboxEntry } from '../../connections/agent/inbox'
import { renderLocalizedMarkdown } from '../../ui/markdown-helpers'

/** 离线副本只用已入箱的正文。标题按纯文本处理，不重取行情。 */
export function reportHtml(entry: Pick<InboxEntry, 'title' | 'ts' | 'body'>): string {
  const title = (entry.title || 'KATANA').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const date = new Date(entry.ts).toISOString()
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>body{max-width:72ch;margin:auto;padding:4%;font:1rem/1.65 system-ui;overflow-wrap:anywhere}
pre{white-space:pre-wrap}table{border-collapse:collapse}th,td{padding:.4em;border:thin solid}h2{break-after:avoid}</style>
</head><body><header><h1>${title}</h1><time>${date}</time></header><main>${renderLocalizedMarkdown(entry.body)}</main></body></html>`
}

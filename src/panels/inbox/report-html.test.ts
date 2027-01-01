// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { reportHtml } from './report-html'

it('从收件箱原文生成静态副本，标题与正文都不能插入脚本或远程图片', () => {
  const html = reportHtml({
    title: '报告 & </title><script>bad()</script>',
    ts: 0,
    body: '**收盘** <script>bad()</script> ![图](https://example.org/chart)',
  })
  expect(html).toContain('报告 &amp; &lt;/title&gt;')
  expect(html).toContain('<strong>收盘</strong>')
  expect(html).toContain('1970-01-01T00:00:00.000Z')
  expect(html).toContain("default-src 'none'")
  expect(html).not.toMatch(/<(script|img)\b/i)
})

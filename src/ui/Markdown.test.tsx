// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { renderMarkdown } from './Markdown'

describe('Agent 回话的 Markdown', () => {
  it('常用的写法照常画：粗体、列表、表格、代码', () => {
    const html = renderMarkdown('**波动**大\n\n- 一\n- 二\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n`code`')
    expect(html).toContain('<strong>波动</strong>')
    expect(html).toContain('<li>一</li>')
    expect(html).toContain('<table>')
    expect(html).toContain('<code>code</code>')
  })

  it('HTML 原样当字写出来，不执行', () => {
    const html = renderMarkdown('<img src=x onerror=alert(1)><script>alert(1)</script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;script&gt;')
  })

  it('不画图片，只写说明', () => {
    const html = renderMarkdown('![走势](https://example.com/x.png?q=secret)')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('example.com')
    expect(html).toContain('[图片：走势]')
  })

  it('链接只认 http(s)，新标签页打开、不带来源', () => {
    expect(renderMarkdown('[看](https://example.com)')).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">看</a>',
    )
    expect(renderMarkdown('[坏](javascript:alert(1))')).not.toContain('<a')
    expect(renderMarkdown('[本地](/api/secret)')).not.toContain('<a')
  })

  it('占位符的位置留一个槽（角标画在里面）；序号超出槽数的当没有', () => {
    const html = renderMarkdown('涨停 58 家\uE0000\uE001，**加粗**\uE0001\uE001。', 2)
    expect(html).toContain('58 家<span class="k-md-slot" data-slot="0"></span>，')
    expect(html).toContain('<strong>加粗</strong><span class="k-md-slot" data-slot="1"></span>。')
    expect(renderMarkdown('甲\uE0005\uE001乙', 1)).toBe('<p>甲乙</p>\n')
    expect(renderMarkdown('甲\uE0000\uE001乙')).toBe('<p>甲乙</p>\n')
  })
})

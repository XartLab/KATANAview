// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { Checkbox } from './Checkbox'

const noop = () => {}

describe('Checkbox 的名字', () => {
  it('没有文字的（表格里一行一个）：名字来自 label，直接挂在 role=checkbox 的元素上', () => {
    const html = renderToStaticMarkup(<Checkbox checked onChange={noop} label="价位合并显示" />)
    expect(html).toMatch(/role="checkbox"[^>]*aria-label="价位合并显示"|aria-label="价位合并显示"[^>]*role="checkbox"/)
    expect(html).not.toContain('<label')
  })

  it('带文字的：文字是个 label，role=checkbox 的元素用 aria-labelledby 指向它（<label for> 标不到 span）', () => {
    const html = renderToStaticMarkup(
      <Checkbox checked={false} onChange={noop}>
        成交量
      </Checkbox>,
    )
    const labelled = html.match(/aria-labelledby="([^"]+)"/)?.[1]
    expect(labelled).toBeTruthy()
    expect(html).toContain(`<label id="${labelled}"`)
    expect(html).toContain('>成交量</label>')
    expect(html).not.toContain('aria-label=')
  })
})

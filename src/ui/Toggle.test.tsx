// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { Toggle } from './Toggle'

describe('Toggle', () => {
  it('关：显示「关」，LED 不亮', () => {
    const html = renderToStaticMarkup(<Toggle checked={false} onChange={() => {}} label="成交量" />)
    expect(html).toContain('class="k-sw"')
    expect(html).toContain('>关<')
    expect(html).toContain('class="k-led"')
    expect(html).not.toContain('k-led on')
  })

  it('开：显示「开」，LED 亮', () => {
    const html = renderToStaticMarkup(<Toggle checked onChange={() => {}} label="成交量" />)
    expect(html).toContain('>开<')
    expect(html).toContain('class="k-led on"')
    expect(html).toContain('aria-label="成交量"')
  })
})

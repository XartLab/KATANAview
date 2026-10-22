// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { Toggle } from './Toggle'

describe('Toggle', () => {
  it('关：role=switch，aria-checked=false，没有「开 / 关」字样', () => {
    const html = renderToStaticMarkup(<Toggle checked={false} onChange={() => {}} label="成交量" />)
    expect(html).toContain('class="k-sw"')
    expect(html).toContain('role="switch"')
    expect(html).toContain('aria-checked="false"')
    expect(html).toContain('aria-label="成交量"')
    expect(html).not.toMatch(/>[开关]</)
  })

  it('开：aria-checked=true，圆钮带 data-checked（外观靠它移动、轨道着色）', () => {
    const html = renderToStaticMarkup(<Toggle checked onChange={() => {}} label="成交量" />)
    expect(html).toContain('aria-checked="true"')
    expect(html).toMatch(/class="k-sw-thumb"[^>]*data-checked|data-checked[^>]*class="k-sw-thumb"/)
  })
})

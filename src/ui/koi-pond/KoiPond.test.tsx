// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { KoiPond } from './KoiPond'

describe('KoiPond', () => {
  it('渲染出一个 aria-hidden 的 canvas，别的什么都没有', () => {
    const html = renderToStaticMarkup(<KoiPond />)
    expect(html).toMatch(/^<canvas /)
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('class="k-koi-pond"')
    expect(html.match(/<canvas/g)).toHaveLength(1)
    expect(html).not.toContain('<div')
  })

  it('className 加在默认的类后面', () => {
    expect(renderToStaticMarkup(<KoiPond className="gate-bg" />)).toContain('class="k-koi-pond gate-bg"')
  })
})

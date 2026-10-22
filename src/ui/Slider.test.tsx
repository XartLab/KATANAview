// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { Slider } from './Slider'

describe('Slider 的结构', () => {
  it('名字只在 range 输入上，没有 role 的 div 不带 aria-label（#472 P-07）', () => {
    const html = renderToStaticMarkup(<Slider value={1} min={0} max={5} onValue={() => {}} label="音量" />)
    expect(html.match(/aria-label="音量"/g)).toHaveLength(1)
    expect(html).toMatch(/<input aria-label="音量"[^>]*type="range"/)
  })
})

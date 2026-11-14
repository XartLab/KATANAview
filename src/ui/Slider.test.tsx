// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { Slider } from './Slider'

describe('Slider 的结构', () => {
  it('名字只在真正的 slider（把手）上，没有 role 的 span 不带 aria-label（#472 P-07）', () => {
    const html = renderToStaticMarkup(<Slider value={1} min={0} max={5} onValue={() => {}} label="音量" />)
    expect(html.match(/aria-label="音量"/g)).toHaveLength(1)
    // 改前（Base UI）把手里是 <input type="range">；Radix 的把手本身就是 role=slider 的 span（range 输入只在表单里才出现）。
    expect(html).toMatch(/<span role="slider" aria-label="音量"/)
  })
})

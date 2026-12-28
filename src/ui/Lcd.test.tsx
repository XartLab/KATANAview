// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { DotMatrix, DOT_PITCH, DOT_SIZE } from './DotMatrix'
import { Lcd } from './Lcd'

describe('Lcd 读数窗', () => {
  it('标签、数值、小字各一行；涨跌色走 tone，没有数据显示「—」并标 is-empty', () => {
    const html = renderToStaticMarkup(<Lcd label="NET" value="+12.30" tone="up" note="+1.23% · USDT" fill />)
    expect(html).toContain('class="k-lcd fill tone-up"')
    expect(html).toContain('<span class="t">NET</span>')
    expect(html).toContain('<span class="v"><span class="k-live-flash">+12.30</span></span>')
    expect(html).toContain('<span class="n">+1.23% · USDT</span>')
    const empty = renderToStaticMarkup(<Lcd label="PF" value={null} tone="up" />)
    expect(empty).toContain('is-empty')
    expect(empty).not.toContain('tone-up')
    expect(empty).toContain('<span class="v">—</span>')
    expect(empty).not.toContain('class="n"')
  })
})

describe('DotMatrix 点阵纹理', () => {
  it('是 4px 实、2px 空的方点（6px 一格），颜色可换', () => {
    const html = renderToStaticMarkup(
      <svg>
        <defs>
          <DotMatrix id="d" color="red" />
        </defs>
      </svg>,
    )
    expect(DOT_SIZE).toBe(4)
    expect(DOT_PITCH - DOT_SIZE).toBe(2)
    expect(html).toContain('<pattern id="d" width="6" height="6" patternUnits="userSpaceOnUse">')
    expect(html).toContain('width="4" height="4"')
    expect(html).toContain('fill:red')
  })
})

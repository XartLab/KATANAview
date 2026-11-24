// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isSafeColor } from './appearance'

describe('配色值白名单（#2087 审阅 1：image-set 信标）', () => {
  const ok = [
    '#fff',
    '#10101080',
    'rebeccapurple',
    'transparent',
    'rgb(10 20 30 / 50%)',
    'oklch(0.7 0.1 200deg)',
    'hsla(10, 20%, 30%, .5)',
  ]
  const bad = [
    'image-set("http://127.0.0.1:1/beacon" 1x)',
    '-webkit-image-set("http://x" 1x)',
    'url(http://x)',
    'cross-fade(a, b)',
    'var(--bg-100)',
    'rgb(0 0 0) url(x)',
    'red; background: url(x)',
    'src("x")',
  ]
  it.each(ok)('收 %s', (value) => {
    expect(isSafeColor(value)).toBe(true)
  })
  it.each(bad)('拒 %s', (value) => {
    expect(isSafeColor(value)).toBe(false)
  })
})

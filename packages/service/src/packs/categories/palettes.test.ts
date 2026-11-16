// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isSafeColor } from './palettes.ts'

// 跟前端 src/styles/palette-color.test.ts 同一组样例（两边各有一份判断，#2087 审阅 1）。
describe('配色值白名单', () => {
  it.each([
    '#fff',
    '#10101080',
    'rebeccapurple',
    'transparent',
    'rgb(10 20 30 / 50%)',
    'oklch(0.7 0.1 200deg)',
    'hsla(10, 20%, 30%, .5)',
  ])('收 %s', (value) => expect(isSafeColor(value)).toBe(true))
  it.each([
    'image-set("http://127.0.0.1:1/beacon" 1x)',
    '-webkit-image-set("http://x" 1x)',
    'url(http://x)',
    'cross-fade(a, b)',
    'var(--bg-100)',
    'rgb(0 0 0) url(x)',
    'red; background: url(x)',
    'src("x")',
  ])('拒 %s', (value) => expect(isSafeColor(value)).toBe(false))
})

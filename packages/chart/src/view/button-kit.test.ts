// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { floatShadow } from './button-kit'

describe('浮动按钮底板的影子', () => {
  it('深底照旧是 35% 的黑影；亮底（浅色主题）收成 12% 的淡影', () => {
    // #070707 是 Graphite 的内容底，#fbfaf6 是 Paper 的内容底（KATANAview #2734）。
    expect(floatShadow('#070707')).toBe('0 2px 8px rgba(0,0,0,.35)')
    expect(floatShadow('#fbfaf6')).toBe('0 1px 4px rgba(0,0,0,.12)')
  })
})

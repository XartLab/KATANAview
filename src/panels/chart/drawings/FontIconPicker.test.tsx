// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { I18nProvider } from '@lingui/react'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { EMOJI_CATEGORIES } from './emoji-catalog'
import { FontIconPicker } from './FontIconPicker'
import { ICON_CATEGORIES, STICKERS } from './font-icons-catalog'

beforeAll(() => activateLocale('zh-CN'))

const html = (tab: 'emoji' | 'sticker' | 'icon') =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FontIconPicker initialTab={tab} onClose={() => {}} onPick={() => {}} />
    </I18nProvider>,
  )

describe('图标与表情的字形面板', () => {
  it('目录齐全：表情 8 类、图标 6 类、贴图有内容', () => {
    expect(EMOJI_CATEGORIES).toHaveLength(8)
    expect(ICON_CATEGORIES).toHaveLength(6)
    expect(STICKERS.length).toBeGreaterThan(0)
  })

  it('表情页：有类别条，第一类的表情都画出来；三页签齐', () => {
    const page = html('emoji')
    expect(page).toContain('笑脸与人')
    expect(page).toContain(EMOJI_CATEGORIES[0].glyphs[0])
    for (const label of ['表情', '贴图', '图标']) expect(page).toContain(label)
  })

  it('贴图页没有类别条；图标页每格是 SVG', () => {
    expect(html('sticker')).not.toContain('kc-glyph-cats')
    expect(html('icon')).toContain('<svg')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { SymbolListsMenu, type SymbolListsOption } from './SymbolListsMenu'

// 搜索窗里勾进几个列表（W09）：行尾按钮说它在几个列表里，左边画它所在的有颜色列表的点。

const lists: SymbolListsOption[] = [
  { id: 'a', name: '自选', color: null },
  { id: 'b', name: '白酒', color: 'blue' },
  { id: 'c', name: '半导体', color: 'green' },
  { id: 'd', name: '红旗', color: 'red' },
  { id: 'e', name: '短线', color: 'purple' },
]
const render = (member: string[]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <SymbolListsMenu code="600519" lists={lists} member={new Set(member)} onToggle={() => {}} />
    </I18nProvider>,
  )

describe('搜索结果里的多列表勾选', () => {
  it('按钮的名字说它在几个列表里；在列表里时按钮亮一档', () => {
    expect(render(['a', 'b'])).toContain('aria-label="600519 加进哪些列表（在 2 个里）"')
    expect(render(['a'])).toContain('kc-ss-lists-btn is-in')
    expect(render([])).not.toContain('is-in')
  })
  it('只给有颜色、且它在里面的列表画点，最多三个，再多写 +N', () => {
    expect(render(['a']).match(/kc-list-dot/g)).toBeNull()
    expect(render(['a', 'c']).match(/kc-list-dot is-flag-green/g)).toHaveLength(1)
    const many = render(['b', 'c', 'd', 'e'])
    expect(many.match(/kc-list-dot/g)).toHaveLength(3)
    expect(many).toContain('+1')
  })
})

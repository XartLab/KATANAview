// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { NoSourceLine } from './NoSourceLine'
import type { PanelContext } from './types'

const render = (names: string[]) =>
  renderMarkup(
    <I18nProvider i18n={i18n}>
      <NoSourceLine ctx={{} as PanelContext} names={names} />
    </I18nProvider>,
  )

describe('没有数据源的一行灰字（#2357）', () => {
  it('写缺哪几块，后面是「去连接」', () => {
    const html = render(['新闻', '关键统计'])
    expect(html).toContain('新闻、关键统计：还没有数据源')
    expect(html).toContain('去连接')
    expect(html).not.toContain('未实装')
  })

  it('没有缺的块就什么都不画', () => {
    expect(render([])).toBe('')
  })
})

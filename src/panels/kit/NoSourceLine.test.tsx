// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { NoSourceLine } from './NoSourceLine'
import type { PanelContext } from './types'

const render = (props: { unsupported: string[]; connectable: string[]; how?: string }) =>
  renderMarkup(
    <I18nProvider i18n={i18n}>
      <NoSourceLine ctx={{} as PanelContext} {...props} />
    </I18nProvider>,
  )

describe('没有数据源的一行灰字（#2357）', () => {
  it('没有任何源能提供的：写「尚未支持」，行尾一样有「去连接」打开连接管理（#2357 实现决定 3）', () => {
    const html = render({ unsupported: ['新闻', '关键统计'], connectable: [] })
    expect(html).toContain('新闻、关键统计：尚未支持')
    expect(html).toContain('去连接')
    expect(html).not.toContain('未实装')
  })

  it('连数据源能补上的：可见的半句说去哪配，后面是「去连接」', () => {
    const html = render({
      unsupported: ['新闻', '财务'],
      connectable: ['五档盘口'],
      how: '在「连接 › A 股数据源」指一个有盘口的源',
    })
    expect(html).toContain('新闻、财务：尚未支持')
    expect(html).toContain('五档盘口：还没有数据源，在「连接 › A 股数据源」指一个有盘口的源')
    expect(html).toContain('去连接')
  })

  it('没有缺的块就什么都不画', () => {
    expect(render({ unsupported: [], connectable: [] })).toBe('')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { NoSourceLine, type ConnectableBlock } from './NoSourceLine'
import type { PanelContext } from './types'

const render = (props: { unsupported: string[]; connectable: ConnectableBlock[] }) =>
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

  it('配了就有的：每块各写去哪配，原因放悬停提示，后面是「去连接」', () => {
    const html = render({
      unsupported: ['关键统计'],
      connectable: [
        { name: '新闻', how: '装新闻包并起新闻服务' },
        { name: '五档盘口', how: '在「连接 › A 股数据源」指一个有盘口的源', why: '这个源没有盘口' },
      ],
    })
    expect(html).toContain('关键统计：尚未支持')
    expect(html).toContain('新闻：还没有数据源，装新闻包并起新闻服务')
    expect(html).toContain('五档盘口：还没有数据源，在「连接 › A 股数据源」指一个有盘口的源')
    expect(html).toContain('title="这个源没有盘口"')
    expect(html).toContain('去连接')
  })

  it('没有缺的块就什么都不画', () => {
    expect(render({ unsupported: [], connectable: [] })).toBe('')
  })
})

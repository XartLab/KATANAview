// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import '../../i18n/test-locale'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { SymbolNews } from './SymbolNews'

// 没装新闻包时「新闻」一节的空态（PR #2433 第 96 轮评审）：写原因（没有新闻数据源）与怎么开（装新闻包并起新闻服务），
// 跟图表事件栏一个说法；不写「未实装」（功能做好了，缺的是数据源），也不画任何一条假新闻。
// 不用 vi.mock（同 SymbolDetailsBody.test.tsx）：宿主没有任何连接，新闻数据集就真的没有提供者。
const host = () => ({ store: createStore({ prefs: { connections: [] } }) }) as unknown as PanelHost
const ctx = {
  instance: { id: 'sd', kind: 'symbolDetails', group: 'A', symbol: '605990.XSHG' },
} as unknown as PanelContext

describe('品种详情的新闻一节：没有新闻数据源', () => {
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host()}>
        <SymbolNews ctx={ctx} symbol="605990.XSHG" />
      </PanelHostContext>
    </I18nProvider>,
  )
  it('写原因与怎么开，跟事件栏同一句', () => {
    expect(html).toContain('没有新闻数据源：装新闻包并起新闻服务')
  })
  it('不写「未实装」，没有新闻列表与「更多」', () => {
    expect(html).not.toContain('未实装')
    expect(html).not.toContain('kc-sd-news')
    expect(html).not.toContain('更多')
  })
})

describe('品种详情的新闻一节：场所不在新闻服务的市场里（模拟行情、OKX）', () => {
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host()}>
        <SymbolNews ctx={ctx} symbol="SIM1USDT-PERP.SIM" />
      </PanelHostContext>
    </I18nProvider>,
  )
  it('写这个市场没有新闻，不叫人去装新闻包（装了也没有）', () => {
    expect(html).toContain('这个市场的品种没有新闻')
    expect(html).not.toContain('装新闻包')
    expect(html).not.toContain('更多')
  })
})

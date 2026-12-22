// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { anyConnected } from '../../connections/sources/data-sources'
import { resolveSettings } from '../kit/config'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { DEFAULT_WATCHLISTS, type WatchlistItem } from '../kit/symbol/watchlists'
import { watchlistSpec } from './spec'
import { WatchlistBody } from './WatchlistBody'

// 实时行情和日 K 订阅不提供服务端快照。这里只测列表为空或被筛掉时仍能从主体添加。
vi.mock('../../connections/sources/data-sources', async (original) => ({
  ...(await original<typeof import('../../connections/sources/data-sources')>()),
  useDirectory: () => null,
  useLiveQuotes: () => new Map(),
  anyConnected: vi.fn(() => false),
}))
vi.mock('./use-daily-prepare', () => ({
  useDailyPrepare: () => ({ summary: () => ({ preparing: [], data: [], config: [] }) }),
}))

function render(items: WatchlistItem[], settings: Record<string, string> = {}) {
  const prefs = { connections: [], watchlists: [{ ...DEFAULT_WATCHLISTS[0], items }] }
  const host = { store: createStore({ prefs }) } as unknown as PanelHost
  const ctx = {
    spec: watchlistSpec,
    settings: resolveSettings(watchlistSpec, settings),
    instance: { config: { columns: [] }, group: 'A' },
  } as unknown as PanelContext
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host}>
        <WatchlistBody ctx={ctx} />
      </PanelHostContext>
    </I18nProvider>,
  )
}

it('未连接的空表保留添加入口和连接操作', () => {
  const html = render([])
  expect(html).toContain('添加品种')
  expect(html).toContain('连接…')
})
it.each(['w-default', '@all', '@ungrouped'])('已连接的空表 %s 只保留一个添加品种按钮', (list) => {
  vi.mocked(anyConnected).mockReturnValueOnce(true)
  const html = render([], { list })
  expect(html.match(/添加品种/g)).toHaveLength(1)
  expect(html).not.toContain('连接…')
})
it('在列表内筛选无结果时仍可添加品种，也可以清除筛选', () => {
  const html = render([{ type: 'symbol', ref: 'BTCUSDT-PERP.BINANCE' }], { venue: 'XSHG' })
  expect(html).toContain('没有匹配的品种')
  expect(html).toContain('清除筛选')
  expect(html).toContain('添加品种')
  expect(html).toContain('筛选自选')
})

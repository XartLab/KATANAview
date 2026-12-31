// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { I18nProvider } from '@lingui/react'
import { i18n } from '@lingui/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { tradeRig } from '../ledger-tables/panel-trading-fixture'
import { BookTrade } from './BookTrade'

// 真的确认框画在浮层里，静态渲染看不到；这里只认它挂没挂上。
vi.mock('../kit/order/ConfirmOrder', () => ({
  ConfirmOrder: ({ title }: { title: string }) => <output>{title}</output>,
}))

beforeAll(() => activateLocale('zh-CN'))

it('交易条收着时，要确认的单照样弹确认框', () => {
  const { trading } = tradeRig(vi, false, '', '', 'paper', 'BTCUSDT-PERP.SIM')
  const host = {
    execution: { store: createStore({ version: 1, quoteVersion: 1 }), positions: () => [] },
    ledger: { store: createStore({ version: 1, status: 'ready' }), query: () => [], queryAll: () => [] },
    store: createStore({ prefs: { connections: [] } }),
  } as unknown as PanelHost
  const html = (confirming: object | null) =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PanelHostContext value={host}>
          <BookTrade
            ctx={{ instance: { id: 'book-1' }, settings: {} } as unknown as PanelContext}
            symbol="BTCUSDT-PERP.SIM"
            base="BTC"
            trading={{ ...trading, confirming: confirming as never }}
          />
        </PanelHostContext>
      </I18nProvider>,
    )
  expect(html(null)).not.toContain('<output>')
  const asking = html({ side: 'buy', title: '确认买入', lines: [], request: {} })
  expect(asking).toContain('data-short')
  expect(asking.match(/<output>确认买入<\/output>/g)).toHaveLength(1)
})

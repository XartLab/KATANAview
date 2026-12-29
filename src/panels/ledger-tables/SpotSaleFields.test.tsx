// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { providerName } from '../../connections/connect/connection'
import { activateLocale, i18n } from '../../i18n/i18n'
import { SpotSaleFields } from './SpotSaleFields'
import type { useSpotSale } from './use-spot-sale'

beforeAll(() => activateLocale('zh-CN'))

it.each([
  ['okx', 'OKX'],
  ['binance', '币安'],
])('现货平仓写明是哪家的余额：%s', (provider, name) => {
  const sale = {
    ask: { kind: 'spot', ccy: 'ETH', booked: '2', available: '7', tied: '0', sure: true, orders: [] },
    most: '7',
    failed: null,
    cancel: true,
    qty: '8',
    over: true,
    ready: false,
  } as unknown as ReturnType<typeof useSpotSale>
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <SpotSaleFields sale={sale} instrument="ETHUSDT" exchange={providerName(provider)} />
    </I18nProvider>,
  )
  expect(html).toContain(`软件记的是这里买了 2 ETH，${name} 上可用 7 ETH，要卖多少？`)
  expect(html).toContain(`超过 ${name} 上可用的 7 ETH`)
})

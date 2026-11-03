// SPDX-License-Identifier: AGPL-3.0-only
import { computeStats, utcClock, type StatTrip } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { TradingCalendar } from './TradingCalendar'

// 2026-10-07（周三）平掉的两笔，日历默认翻到 2026 年 10 月
const CLOSE = Date.UTC(2026, 9, 7, 8)
const trip = (id: string, pnl: string): StatTrip => ({
  id,
  instrument: 'BTC-USDT-SWAP',
  direction: 'long',
  status: 'closed',
  closeTime: CLOSE,
  holdMs: 60_000,
  pnl,
  pnlCurrency: 'USDT',
  fees: [],
  notional: '1000',
  notionalCurrency: 'USDT',
  missingOpen: false,
  fromOpening: false,
  playbookId: null,
})
const stats = computeStats('USDT', [trip('a', '10'), trip('b', '5')], { clock: utcClock })
const render = () =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <TradingCalendar stats={stats} now={CLOSE} />
    </I18nProvider>,
  )

beforeAll(() => activateLocale('en'))
afterAll(() => activateLocale('zh-CN'))

describe('交易日历切到英文', () => {
  it('星期表头是 Mon…Sun（「日」不跟图表设置里的 Days 混），笔数是 trade 不是 fill', () => {
    const html = render()
    const headers = [...html.matchAll(/role="columnheader"[^>]*>([^<]*)</g)].map((match) => match[1])
    expect(headers.slice(-7)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    expect(html).not.toContain('Days')
    expect(html).toContain('2 trades')
    expect(html).not.toMatch(/\d fills?\b/)
  })
})

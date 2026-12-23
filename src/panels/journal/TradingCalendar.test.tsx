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
const render = (trips = [trip('a', '10'), trip('b', '5')]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <TradingCalendar stats={computeStats('USDT', trips, { clock: utcClock })} now={CLOSE} />
    </I18nProvider>,
  )

beforeAll(() => activateLocale('en'))
afterAll(() => activateLocale('zh-CN'))

describe('交易日历切到英文', () => {
  it.each([
    ['100.005000000000001', '+100.00'],
    ['100.014999999999999', '+100.02'],
  ])('日格与合计按台账精度舍入 %s', (pnl, wrong) => {
    const html = render([trip('a', pnl)])
    expect(html).toContain('+100.01')
    expect(html).not.toContain(wrong)
  })

  it('空月不写合计，持平日和未交易日分开，前一个月的盈亏不带进来', () => {
    expect(render([])).not.toContain('data-slot="calendar-total"')
    const html = render([
      trip('a', '10'),
      trip('b', '-10'),
      { ...trip('c', '-100'), closeTime: Date.UTC(2026, 8, 30, 8) },
    ])
    expect(html).toContain('data-slot="calendar-total" data-tone="flat"')
    expect(html).toContain('data-date="2026-10-07" data-tone="flat"')
    expect(html).toContain('data-date="2026-10-06" data-tone="none"')
    expect(html).toContain('width:50%')
    expect(html).not.toContain('100.00')
  })

  it('星期表头是 Mon…Sun（「日」不跟图表设置里的 Days 混），笔数是 trade 不是 fill', () => {
    const html = render()
    expect(html).toContain('data-slot="calendar-heatmap"')
    expect(html).toContain('data-slot="calendar-total" data-tone="up"')
    expect(html).toContain('+15.00 USDT')
    expect(html).toContain('data-date="2026-10-07" data-tone="pos1"')
    expect(html).toContain('data-today="true"')
    expect(html).toContain('class="kc-jr-cal-hit"')
    const headers = [...html.matchAll(/role="columnheader"[^>]*>([^<]*)</g)].map((match) => match[1])
    expect(headers.slice(-7)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    expect(html).not.toContain('Days')
    expect(html).toContain('2 trades')
    expect(html).not.toMatch(/\d fills?\b/)
  })
})

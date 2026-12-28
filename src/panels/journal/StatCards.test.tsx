// SPDX-License-Identifier: AGPL-3.0-only
import { computeStats, utcClock, type StatTrip } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { StatCards } from './StatCards'

// #1684：交易日志统计卡的金额都按计价币种的显示精度写（USDT 2 位），数字与单位之间有空格。
// 复现用的是票里的那笔：净盈亏 379.20638368，一笔盈利、没有亏损，最大回撤 0。
const trip = (id: string, pnl: string, currency = 'USDT'): StatTrip => ({
  id,
  instrument: 'BTC-USDT-SWAP',
  direction: 'long',
  status: 'closed',
  closeTime: Date.UTC(2026, 9, 7, 8),
  holdMs: 60_000,
  pnl,
  pnlCurrency: currency,
  fees: [],
  notional: '1000',
  notionalCurrency: currency,
  missingOpen: false,
  fromOpening: false,
  playbookId: null,
})
const text = (currency: string, pnl: string) => {
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <StatCards stats={computeStats(currency, [trip('a', pnl, currency)], { clock: utcClock })} />
    </I18nProvider>,
  )
  expect(html).toContain('data-slot="metric-card-grid"')
  expect(html.match(/data-slot="metric-card"/g)).toHaveLength(6)
  // 一张卡一段：标题 + 读数，去掉标签，只留用户看到的文字
  return [...html.matchAll(/<article[^>]*>(.*?)<\/article>/g)].map((match) => match[1].replace(/<[^>]*>/g, ''))
}

beforeAll(() => activateLocale('zh-CN'))
afterAll(() => activateLocale('zh-CN'))

describe('交易日志统计卡的数字（#1684）', () => {
  it('净盈亏、盈亏比、平均盈 / 亏都按 USDT 2 位写，单位前有空格', () => {
    const [net, , factor, expectancy, average] = text('USDT', '379.20638368')
    expect(net).toContain('+379.21 USDT')
    expect(net).not.toContain('379.20638368')
    expect(factor).toContain('+379.21 / 0.00')
    expect(average).toContain('+379.21')
    expect(average).not.toContain('379.2063')
    expect(expectancy).toContain('+379.21 USDT')
    expect(expectancy).toContain('共 1 笔')
  })

  it('最大回撤为 0 写 0.00，不写整数 0', () => {
    const drawdown = text('USDT', '379.20638368')[5]
    expect(drawdown).toContain('0.00 USDT')
    expect(drawdown).not.toMatch(/(^|[^.\d])0 ?USDT/)
  })

  it('计价币位数不定（BTC）时不假装 2 位：最多 8 位、去掉多余的 0', () => {
    expect(text('BTC', '0.12500000')[0]).toContain('+0.125 BTC')
  })
})

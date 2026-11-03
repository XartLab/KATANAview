// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi, beforeAll } from 'vite-plus/test'
import type { PanelContext } from '../kit/types'
import { ChartPrice } from './ChartPrice'
import { ChartStats } from './ChartStats'
import { useHeaderQuote } from './use-header-quote'
import { activateLocale, i18n } from '../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 渲染用到 useLingui 的组件要包 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

vi.mock('./use-header-quote', () => ({ useHeaderQuote: vi.fn() }))
const quoteIs = (value: ReturnType<typeof useHeaderQuote>) => vi.mocked(useHeaderQuote).mockReturnValue(value)
const ctx = {} as PanelContext
const none = { quote: null, quoteCurrency: null, close: null, rescaled: false }

describe('图表头的价格与统计块', () => {
  it('没有行情：什么都不画（工具条上不占位，也没有「—」）', () => {
    quoteIs(none)
    expect(renderToStaticMarkup(<ChartPrice ctx={ctx} />)).toBe('')
    expect(renderToStaticMarkup(<ChartStats ctx={ctx} />)).toBe('')
  })

  it('头上的价等于最后一根的收盘（行情里的 last 不进头部）', () => {
    quoteIs({
      quote: { last: 107_740.6, changePercent: 3, quoteVolume: 1 },
      quoteCurrency: 'USDT',
      rescaled: false,
      close: { close: 107_738.5, precision: 1 },
    })
    const price = renderToStaticMarkup(<ChartPrice ctx={ctx} />)
    expect(price).toContain('107738.5')
    expect(price).not.toContain('107740.6')
  })

  it('有行情：价格带涨跌色；统计块是标签在前、读数在后，带计价币，只出有数据的', () => {
    quoteIs({
      quote: { last: 100_000, changePercent: 0, quoteVolume: 6_670_000_000, fundingRate: -0.0002 },
      quoteCurrency: 'USDT',
      rescaled: false,
      close: { close: 98_500, precision: 1 },
    })
    const price = renderToStaticMarkup(<ChartPrice ctx={ctx} />)
    expect(price).toContain('98500.0')
    expect(price).toContain('kc-quote-change is-down')
    const stats = renderToStaticMarkup(<ChartStats ctx={ctx} />)
    expect(stats.indexOf('24H 成交额')).toBeLessThan(stats.indexOf('6.7B USDT'))
    expect(stats).toContain('资金费率')
    expect(stats).not.toContain('持仓量')
    expect(stats).not.toContain('成交量')
    expect(stats).not.toContain('—')
  })
})

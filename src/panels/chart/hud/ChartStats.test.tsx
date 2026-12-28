// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi, beforeAll } from 'vite-plus/test'
import type { PanelContext } from '../../kit/types'
import { ChartStats } from './ChartStats'
import { useHeaderQuote } from './use-header-quote'
import { activateLocale, i18n } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 渲染用到 useLingui 的组件要包 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

vi.mock('./use-header-quote', () => ({ useHeaderQuote: vi.fn() }))
const quoteIs = (value: ReturnType<typeof useHeaderQuote>) => vi.mocked(useHeaderQuote).mockReturnValue(value)
const ctx = {} as PanelContext
const none = { quote: null, quoteCurrency: null, close: null, rescaled: false }

describe('图表头的统计块', () => {
  it('没有行情：什么都不画（工具条上不占位，也没有「—」）', () => {
    quoteIs(none)
    expect(renderToStaticMarkup(<ChartStats ctx={ctx} />)).toBe('')
  })

  it('有行情：统计块是标签在前、读数在后，带计价币，只出有数据的', () => {
    quoteIs({
      quote: { last: 100_000, changePercent: 0, quoteVolume: 6_670_000_000, fundingRate: -0.0002 },
      quoteCurrency: 'USDT',
      rescaled: false,
      close: { close: 98_500, precision: 1 },
    })
    const stats = renderToStaticMarkup(<ChartStats ctx={ctx} />)
    expect(stats.indexOf('24H 成交额')).toBeLessThan(stats.indexOf('6.7B USDT'))
    expect(stats).toContain('资金费率')
    expect(stats).not.toContain('持仓量')
    expect(stats).not.toContain('成交量')
    expect(stats).not.toContain('—')
  })
})

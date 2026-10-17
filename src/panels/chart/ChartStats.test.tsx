import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PanelContext } from '../kit/types'
import { ChartPrice } from './ChartPrice'
import { ChartStats } from './ChartStats'
import { useHeaderQuote } from './use-header-quote'

vi.mock('./use-header-quote', () => ({ useHeaderQuote: vi.fn() }))
const quoteIs = (value: ReturnType<typeof useHeaderQuote>) => vi.mocked(useHeaderQuote).mockReturnValue(value)
const ctx = {} as PanelContext

describe('图表头的价格与统计块', () => {
  it('没有行情：什么都不画（工具条上不占位，也没有「—」）', () => {
    quoteIs({ quote: null, precision: null })
    expect(renderToStaticMarkup(<ChartPrice ctx={ctx} />)).toBe('')
    expect(renderToStaticMarkup(<ChartStats ctx={ctx} />)).toBe('')
  })

  it('有行情：价格带涨跌色；统计块是标签在前、读数在后，只出有数据的', () => {
    quoteIs({
      quote: { last: 107_620.5, changePercent: -1.5, quoteVolume: 6_670_000_000, fundingRate: -0.0002 },
      precision: 1,
    })
    const price = renderToStaticMarkup(<ChartPrice ctx={ctx} />)
    expect(price).toContain('107,620.5')
    expect(price).toContain('kc-quote-change is-down')
    const stats = renderToStaticMarkup(<ChartStats ctx={ctx} />)
    expect(stats.indexOf('24H 成交量')).toBeLessThan(stats.indexOf('6.7B'))
    expect(stats).toContain('资金费率')
    expect(stats).not.toContain('持仓量')
    expect(stats).not.toContain('—')
  })
})

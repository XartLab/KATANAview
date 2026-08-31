import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { PokieTickerPanel } from './pokie-ticker'

const news = [
  { id: 'event-1', headline: '业绩增长，营收超预期', source: '测试源', time: '09:00', tag: '财报' },
  { id: 'event-2', headline: '监管发出风险警告', source: '测试源', time: '08:00', tag: '宏观' },
]

describe('PokieTickerPanel', () => {
  it('renders the fixture price sequence, source status, events, and disclaimer', () => {
    const markup = renderToStaticMarkup(<PokieTickerPanel quote={ALL_QUOTES[0]} news={news} />)

    expect(markup).toContain('pokie-price-chart')
    expect(markup).toContain('FIXTURE')
    expect(markup).toContain('事件驱动 · AAPL')
    expect(markup).toContain('业绩增长，营收超预期')
    expect(markup).toContain('监管发出风险警告')
    expect(markup).toContain('仅供参考，不构成投资建议')
    expect(markup).not.toContain('下单')
    expect(markup).not.toContain('买入')
    expect(markup).not.toContain('卖出')
  })

  it('renders a useful empty state without a quote or events', () => {
    const noQuote = renderToStaticMarkup(<PokieTickerPanel quote={undefined} news={news} />)
    const noEvents = renderToStaticMarkup(<PokieTickerPanel quote={ALL_QUOTES[0]} news={[]} />)

    expect(noQuote).toContain('暂无可用交易品种')
    expect(noEvents).toContain('当前品种没有可用 fixture 价格序列或事件')
  })
})

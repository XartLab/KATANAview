// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { __resetWebComponentScriptCacheForTests } from '@/lib/tradingview-widgets/script-loader'
import { TvTickerTagPanel } from './tv-ticker-tag'

const AAPL = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
const NORTH_EXCHANGE = { symbol: '830799.BJ', name: '北交所 830799', market: 'BSE', price: 10, prevClose: 10, open: 10, high: 10, low: 10, volume: 0 }

describe('TvTickerTagPanel', () => {
  let container: HTMLElement
  let root: Root

  beforeEach(() => {
    __resetWebComponentScriptCacheForTests()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.head.querySelectorAll('script[src*="tv-ticker-tag"]').forEach((s) => s.remove())
  })

  it('loads the tv-ticker-tag custom element script once and mounts it with the mapped symbol', async () => {
    act(() => {
      root.render(<TvTickerTagPanel quote={AAPL} />)
    })
    expect(container.querySelector('[data-testid="tv-widget-loading"]')).toBeTruthy()

    const script = document.head.querySelector('script[src*="tv-ticker-tag.js"]') as HTMLScriptElement
    expect(script).toBeTruthy()

    await act(async () => {
      script.dispatchEvent(new Event('load'))
      if (!customElements.get('tv-ticker-tag')) {
        customElements.define('tv-ticker-tag', class extends HTMLElement {})
      }
      await Promise.resolve()
      await Promise.resolve()
    })

    const el = container.querySelector('tv-ticker-tag')
    expect(el).toBeTruthy()
    expect(el!.getAttribute('symbol')).toBe('NASDAQ:AAPL')
    expect(container.querySelector('[data-testid="tv-widget-loading"]')).toBeNull()
  })

  it('renders the unsupported-symbol fallback and never touches the custom element script for uncovered markets', () => {
    act(() => {
      root.render(<TvTickerTagPanel quote={NORTH_EXCHANGE} />)
    })

    expect(container.textContent).toContain('没有已知的 TradingView 交易所映射')
    expect(document.head.querySelector('script[src*="tv-ticker-tag.js"]')).toBeNull()
  })
})

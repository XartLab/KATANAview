// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { TvSymbolInfoPanel } from './tv-symbol-info'

const AAPL = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
const NORTH_EXCHANGE = { symbol: '830799.BJ', name: '北交所 830799', market: 'BSE', price: 10, prevClose: 10, open: 10, high: 10, low: 10, volume: 0 }

function mountRoot(): { container: HTMLElement; root: Root } {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  return { container, root }
}

describe('TvSymbolInfoPanel', () => {
  let container: HTMLElement
  let root: Root

  beforeEach(() => {
    ;({ container, root } = mountRoot())
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('shows the loading state and injects the official iframe embed script for a mapped symbol', () => {
    act(() => {
      root.render(<TvSymbolInfoPanel quote={AAPL} />)
    })

    expect(container.querySelector('[data-testid="tv-widget-loading"]')).toBeTruthy()
    const script = container.querySelector('[data-testid="tv-widget-host"] script') as HTMLScriptElement
    expect(script).toBeTruthy()
    expect(script.src).toBe('https://s3.tradingview.com/external-embedding/embed-widget-symbol-info.js')
    const config = JSON.parse(script.text)
    expect(config.symbol).toBe('NASDAQ:AAPL')
  })

  it('never claims data is ready before the script fires load — only after does the loading overlay clear', () => {
    act(() => {
      root.render(<TvSymbolInfoPanel quote={AAPL} />)
    })
    expect(container.querySelector('[data-testid="tv-widget-loading"]')).toBeTruthy()

    const script = container.querySelector('[data-testid="tv-widget-host"] script') as HTMLScriptElement
    act(() => {
      script.dispatchEvent(new Event('load'))
    })

    expect(container.querySelector('[data-testid="tv-widget-loading"]')).toBeNull()
    expect(container.querySelector('[data-testid="tv-widget-error"]')).toBeNull()
  })

  it('shows an explicit error state with a retry action when the script fails to load', () => {
    act(() => {
      root.render(<TvSymbolInfoPanel quote={AAPL} />)
    })
    const script = container.querySelector('[data-testid="tv-widget-host"] script') as HTMLScriptElement
    act(() => {
      script.dispatchEvent(new Event('error'))
    })

    const errorBox = container.querySelector('[data-testid="tv-widget-error"]')
    expect(errorBox).toBeTruthy()
    const retryBtn = errorBox!.querySelector('button')!
    act(() => {
      retryBtn.click()
    })
    // retry re-mounts: a fresh script tag is injected and loading state returns
    expect(container.querySelector('[data-testid="tv-widget-loading"]')).toBeTruthy()
  })

  it('renders an explicit unsupported-symbol state for markets with no TradingView coverage, without injecting any script', () => {
    act(() => {
      root.render(<TvSymbolInfoPanel quote={NORTH_EXCHANGE} />)
    })

    expect(container.textContent).toContain('没有已知的 TradingView 交易所映射')
    expect(container.querySelector('[data-testid="tv-widget-host"] script')).toBeNull()
  })

  it('removes the injected script on unmount (no leaked nodes across remounts)', () => {
    const { container: c2, root: r2 } = mountRoot()
    act(() => {
      r2.render(<TvSymbolInfoPanel quote={AAPL} />)
    })
    expect(c2.querySelector('[data-testid="tv-widget-host"] script')).toBeTruthy()

    act(() => r2.unmount())
    expect(c2.querySelector('[data-testid="tv-widget-host"] script')).toBeNull()
    c2.remove()
  })
})

// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { LiquidityHeatmapPanel } from './liquidity-heatmap'
import { subscribeLane } from '@/lib/kd-feed'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import type * as BinanceL2Module from '@/lib/use-binance-l2'
import type * as FeedModule from '@/lib/kd-feed'

vi.mock('@/lib/use-binance-l2', async (importOriginal) => {
  const actual = await importOriginal<typeof BinanceL2Module>()
  return { ...actual, useBinanceL2: vi.fn() }
})

vi.mock('@/lib/kd-feed', async (importOriginal) => {
  const actual = await importOriginal<typeof FeedModule>()
  return { ...actual, subscribeLane: vi.fn() }
})

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.mocked(useBinanceL2).mockReturnValue({
    source: 'Binance USDS-M Futures',
    symbol: 'BTCUSDT',
    binanceSymbol: 'btcusdt',
    status: 'ERROR',
    reason: 'invalid-payload',
    bids: [],
    asks: [],
    live: false,
    lastUpdated: null,
    eventTime: null,
    snapshot: null,
    summary: null,
    error: 'Invalid Binance depth payload: bids are required',
  })
  vi.mocked(subscribeLane).mockClear()
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('LiquidityHeatmapPanel real Binance failure boundary', () => {
  it('shows ERROR real-L2 state and never subscribes to synthetic liquidity', async () => {
    await act(async () => root.render(
      <LiquidityHeatmapPanel quote={ALL_QUOTES.find((quote) => quote.symbol === 'BTC-USDT')!} onClose={() => {}} />,
    ))
    expect(container.textContent).toContain('ERROR')
    expect(container.textContent).toContain('BINANCE USDS-M')
    expect(container.textContent).toContain('REAL L2')
    expect(container.textContent).not.toContain('SIM · FIXTURE')
    expect(vi.mocked(subscribeLane)).not.toHaveBeenCalled()
  })
})

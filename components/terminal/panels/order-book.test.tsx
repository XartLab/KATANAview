// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { createExecutionGateway } from '@/lib/execution-gateway'
import { subscribeLane } from '@/lib/kd-feed'
import { useBinanceL2, type BinanceL2State } from '@/lib/use-binance-l2'
import type * as BinanceL2Module from '@/lib/use-binance-l2'
import type * as FeedModule from '@/lib/kd-feed'
import { OrderBookPanel } from './order-book'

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

const cryptoQuote = ALL_QUOTES.find((quote) => quote.symbol === 'BTC-USDT')!

function l2State(overrides: Partial<BinanceL2State>): BinanceL2State {
  return {
    source: 'Binance USDS-M Futures',
    symbol: 'BTCUSDT',
    binanceSymbol: 'btcusdt',
    status: 'EMPTY',
    reason: 'connecting',
    bids: [],
    asks: [],
    live: false,
    lastUpdated: null,
    eventTime: null,
    snapshot: null,
    summary: null,
    error: null,
    ...overrides,
  }
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.mocked(subscribeLane).mockReset()
  vi.mocked(subscribeLane).mockReturnValue(() => {})
  vi.mocked(useBinanceL2).mockReturnValue(l2State({}))
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('OrderBookPanel Binance L2 boundary', () => {
  it('maps real Binance bids and asks to DOM rows without fixture levels', async () => {
    vi.mocked(useBinanceL2).mockReturnValue(l2State({
      status: 'LIVE',
      reason: 'connected',
      live: true,
      bids: [[101, 2], [100, 1]],
      asks: [[102, 3], [103, 4]],
      lastUpdated: 123,
      eventTime: 120,
    }))

    await act(async () => root.render(
      <OrderBookPanel quote={cryptoQuote} executionGateway={createExecutionGateway()} onClose={() => {}} />,
    ))

    const rows = container.querySelectorAll('.dom-ladder-live .dom-row')
    expect(rows).toHaveLength(4)
    expect(rows[0]?.textContent).toContain('103.00')
    expect(rows[0]?.textContent).toContain('4')
    expect(rows[1]?.textContent).toContain('102.00')
    expect(rows[2]?.textContent).toContain('101.00')
    expect(rows[2]?.textContent).toContain('2')
    expect(rows[3]?.textContent).toContain('100.00')
    expect(container.textContent).toContain('BINANCE USDS-M · LIVE')
    expect(container.textContent).not.toContain('FIXTURE PLAYBACK')
    expect(vi.mocked(subscribeLane)).not.toHaveBeenCalled()
  })

  it.each([
    ['connecting', l2State({ status: 'EMPTY', reason: 'connecting' })],
    ['failed', l2State({ status: 'ERROR', reason: 'socket-error', error: 'socket failed' })],
    ['unsupported', l2State({ status: 'UNSUPPORTED', reason: 'unsupported-symbol', binanceSymbol: null })],
  ])('shows %s status and empty DOM data without fixture fallback', async (label, state) => {
    vi.mocked(useBinanceL2).mockReturnValue(state)

    await act(async () => root.render(
      <OrderBookPanel quote={cryptoQuote} executionGateway={createExecutionGateway()} onClose={() => {}} />,
    ))

    expect(container.textContent).toContain(label === 'connecting' ? 'CONNECTING' : state.status)
    expect(container.querySelector('.dom-live-empty')?.textContent).toContain(label === 'connecting' ? 'CONNECTING' : state.status)
    expect(container.querySelectorAll('.dom-ladder-live .dom-row')).toHaveLength(0)
    expect(container.textContent).not.toContain('FIXTURE PLAYBACK')
    expect(vi.mocked(subscribeLane)).not.toHaveBeenCalled()
  })
})

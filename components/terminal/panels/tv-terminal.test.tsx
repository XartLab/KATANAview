// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { createExecutionGateway } from '@/lib/execution-gateway'
import { TvTerminalPanel } from './tv-terminal'

const mocks = vi.hoisted(() => {
  const feed = {
    onReady: vi.fn(),
    depthUnavailableReason: vi.fn(() => '深度未接入'),
  }
  const port = {
    depth: vi.fn((instrument: { ref?: { venue?: string } }) => {
      const kind = instrument.ref?.venue === 'BINANCE' ? 'l2-stream' : instrument.ref?.venue === 'SSE' ? 'snapshot-l5' : 'unavailable'
      return kind === 'unavailable' ? { kind, reason: '深度未接入' } : { kind, subscribe: vi.fn() }
    }),
  }
  return {
    feed,
    port,
    createTvDatafeedAdapter: vi.fn(() => feed),
    getMarketDataReadPort: vi.fn(() => port),
    createGatewayBrokerFactory: vi.fn(() => vi.fn()),
    createLocalStorageSaveLoadAdapter: vi.fn(() => ({})),
    TradingTerminal: vi.fn(() => null),
  }
})

vi.mock('@katana/terminal', () => ({
  DARK_OVERRIDES: {},
  TradingTerminal: mocks.TradingTerminal,
  createGatewayBrokerFactory: mocks.createGatewayBrokerFactory,
  createLocalStorageSaveLoadAdapter: mocks.createLocalStorageSaveLoadAdapter,
  injectReplayButton: vi.fn(),
}))
vi.mock('@/lib/market-data-read-port', () => ({ getMarketDataReadPort: mocks.getMarketDataReadPort }))
vi.mock('@/lib/tv-datafeed-adapter', () => ({ createTvDatafeedAdapter: mocks.createTvDatafeedAdapter }))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  mocks.TradingTerminal.mockClear()
  mocks.createTvDatafeedAdapter.mockClear()
  mocks.feed.onReady.mockClear()
  mocks.feed.depthUnavailableReason.mockImplementation(() => '深度未接入')
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

function props(): Record<string, unknown> {
  return (mocks.TradingTerminal.mock.calls as unknown as Array<[Record<string, unknown>]>).at(-1)?.[0] ?? {}
}

describe('TvTerminalPanel wiring', () => {
  it('shows a visible vendor dependency error instead of a blank host', async () => {
    await act(async () => root.render(<TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />))
    await act(async () => (props().onError as (error: Error) => void)(new Error('sync-tv-vendor failed')))

    expect(container.textContent).toContain('依赖未就绪')
    expect(container.textContent).toContain('sync-tv-vendor')
  })

  it('shows a visible reason while the datafeed is not ready', async () => {
    await act(async () => root.render(<TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />))

    expect(container.textContent).toContain('行情数据依赖未就绪')
    expect(container.textContent).toContain('datafeed')
  })

  it('shows the depth-unavailable reason and never a snapshot label at the same time', async () => {
    const quote = ALL_QUOTES.find((item) => /\d{6}\.(SS|SZ|BJ)$/.test(item.symbol)) ?? ALL_QUOTES[0]
    await act(async () => root.render(<TvTerminalPanel quote={quote} executionGateway={createExecutionGateway()} />))

    expect(container.textContent).toContain('深度未接入')
    expect(container.textContent).not.toContain('快照')
  })

  it('labels A-share five-level depth as 快照 when the feed reports it available', async () => {
    mocks.feed.depthUnavailableReason.mockImplementation(() => undefined as never)
    const quote = ALL_QUOTES.find((item) => /\d{6}\.(SS|SZ|BJ)$/.test(item.symbol)) ?? ALL_QUOTES[0]
    await act(async () => root.render(<TvTerminalPanel quote={quote} executionGateway={createExecutionGateway()} />))

    expect(container.textContent).toContain('快照')
    expect(container.textContent).not.toContain('深度未接入')
  })

  it('reflects the execution gateway lock state in panel copy', async () => {
    const gateway = createExecutionGateway()
    await act(async () => root.render(<TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={gateway} />))
    expect(container.textContent).toContain('已锁定')

    await act(async () => { gateway.unlock() })
    expect(container.textContent).toContain('PAPER 已解锁')
  })

  it('passes the port-backed feed, gateway broker, and save/load adapter without mock datafeed', async () => {
    await act(async () => root.render(<TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />))
    expect(props().datafeed).toBe(mocks.feed)
    expect(mocks.createTvDatafeedAdapter).toHaveBeenCalledWith(mocks.getMarketDataReadPort())
    expect(props().brokerFactory).toBeDefined()
    expect(props().saveLoadAdapter).toBeDefined()
    expect(String(props().datafeed)).not.toContain('createMockDatafeed')
  })

  it('scopes layouts to the workspace and surfaces adapter persist errors visibly', async () => {
    await act(async () => root.render(<TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} workspaceId="ws-42" />))
    const call = mocks.createLocalStorageSaveLoadAdapter.mock.calls.at(-1) as unknown as [string, { workspaceId?: string; onError?: (e: unknown) => void }]
    expect(call[0]).toBe('katana')
    expect(call[1].workspaceId).toBe('ws-42')
    await act(async () => call[1].onError?.(new Error('QuotaExceededError')))
    expect(container.textContent).toContain('布局保存失败')
    expect(container.textContent).toContain('QuotaExceededError')
  })
})

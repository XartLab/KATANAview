// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DARK_OVERRIDES, TradingTerminal } from '@katana/terminal'
import { ALL_QUOTES } from '@/lib/market-data'
import { createExecutionGateway, type ExecutionGateway } from '@/lib/execution-gateway'
import { TvTerminalPanel } from './tv-terminal'
let container: HTMLDivElement
let root: Root
let executionGateway: ExecutionGateway
beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  executionGateway = createExecutionGateway()
  vi.mocked(TradingTerminal).mockClear()
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})
describe('TvTerminalPanel theme boundary', () => {
  it('passes the neutral widget chrome and standard dark chart preset', async () => {
    await act(async () => root.render(<TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={executionGateway} />))
    const props = vi.mocked(TradingTerminal).mock.calls.at(-1)?.[0]
    expect(props).toMatchObject({
      theme: 'Dark',
      customCssUrl: '/tradingview-neutral.css',
      locale: 'zh',
      overrides: DARK_OVERRIDES,
    })
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/test-locale'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { handleChartKeyDown, type ChartKeyDownDeps } from './chart-keydown'

const trade = vi.hoisted(() => ({ scope: null as { accountId: string; instrument: string } | null }))
vi.mock('../trade/trade-menu', async (load) => ({
  ...(await load<typeof import('../trade/trade-menu')>()),
  tradeScopeNow: () => trade.scope,
}))
afterEach(() => {
  trade.scope = null
})

function press(key: string) {
  const openDialog = vi.fn()
  const openPanelDialog = vi.fn()
  const deps = {
    ctx: { instance: { id: 'c' }, workspaceId: 'w', settings: {}, openDialog, openPanelDialog },
    host: { execution: { positions: () => [{ instrument: 'BTC', qty: '1' }] } },
    typing: { isOpen: () => false },
    readout: { on: false },
    live: true,
    reviewing: false,
  } as unknown as ChartKeyDownDeps
  const event = {
    key,
    code: `Key${key.toUpperCase()}`,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    currentTarget: { contains: () => true },
    target: { closest: () => null },
    preventDefault: vi.fn(),
  } as unknown as Parameters<typeof handleChartKeyDown>[0]
  handleChartKeyDown(event, deps)
  return { openDialog, openPanelDialog }
}

it.each(['f', 'j', 'h', 'q'])('图上没有可交易的账户时，%s 照旧打开品种搜索', (key) => {
  const { openDialog, openPanelDialog } = press(key)
  expect(openDialog).toHaveBeenCalledWith({ type: 'instruments', query: key.toUpperCase() })
  expect(openPanelDialog).not.toHaveBeenCalled()
})

it('有持仓时止损键打开保护框', () => {
  trade.scope = { accountId: 'a', instrument: 'BTC' }
  const { openDialog, openPanelDialog } = press('f')
  expect(openDialog).not.toHaveBeenCalled()
  expect(openPanelDialog).toHaveBeenCalledWith('protect', expect.objectContaining({ accountId: 'a' }))
})

// SPDX-License-Identifier: AGPL-3.0-only
import type { KeyboardEvent } from 'react'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { tradeScopeNow } from '../trade/trade-menu'
import { handleChartKeyDown, type ChartKeyDownDeps } from './chart-keydown'

vi.mock('../trade/trade-menu', () => ({ tradeScopeNow: vi.fn() }))

const openDialog = vi.fn()
const openPanelDialog = vi.fn()

function press(key: string) {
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
    stopPropagation: vi.fn(),
  }
  const deps = {
    ctx: { settings: {}, instance: { id: 'c1' }, openDialog, openPanelDialog },
    host: { execution: { positions: () => [{ instrument: 'BTC', qty: '1' }] } },
    typing: { isOpen: () => false },
    readout: { on: false },
    reviewing: false,
  }
  handleChartKeyDown(event as unknown as KeyboardEvent, deps as unknown as ChartKeyDownDeps)
}

beforeEach(() => vi.clearAllMocks())

it.each(['f', 'h', 'j', 'q', 'r'])('没有能在图上下单的账户时，%s 照旧开品种搜索，不丢首字母', (key) => {
  vi.mocked(tradeScopeNow).mockReturnValue(null)
  press(key)
  expect(openDialog).toHaveBeenCalledWith({ type: 'instruments', query: key.toUpperCase() })
  expect(openPanelDialog).not.toHaveBeenCalled()
})

it.each(['f', 'h', 'j'])('有账户有仓位时，%s 打开止盈止损', (key) => {
  vi.mocked(tradeScopeNow).mockReturnValue({ accountId: 'paper', instrument: 'BTC' } as never)
  press(key)
  expect(openPanelDialog).toHaveBeenCalledWith('protect', expect.objectContaining({ accountId: 'paper' }))
  expect(openDialog).not.toHaveBeenCalled()
})

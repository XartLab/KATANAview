// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import type { Instrument } from '@katanaview/market/instruments'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import * as sources from '../../../connections/sources/data-sources'
import { activateLocale } from '../../../i18n/i18n'
import type { PanelHost } from '../../kit/host'
import * as tradeNotes from '../../kit/order/trade-note'
import type { PanelContext } from '../../kit/types'
import { tradeOrderEntries } from './trade-menu'

// 菜单、确认框开着的时候，另一张卖单把可卖的占满：旧菜单和旧确认框都不能再把卖单发出去（#3488）。

const STOCK = '605990.XSHG'
beforeAll(() => activateLocale('zh-CN'))
beforeEach(() => {
  vi.spyOn(sources, 'knownInstrument').mockReturnValue({
    ref: STOCK,
    venue: 'XSHG',
    category: 'stocks',
    board: 'main',
    product: 'spot',
  } as unknown as Instrument)
})
afterEach(() => vi.restoreAllMocks())

/** A 股模拟盘有隔夜的 100 股；fillUp 之后被另一张卖单占满。confirmAbove 是「超过这个名义价值要确认」。 */
function setup(confirmAbove: string) {
  const account = { id: 'a1', name: '模拟', source: 'paper', paper: { market: 'ashare' } }
  const bought = { accountId: 'a1', instrument: STOCK, side: 'buy', qty: '100', time: Date.now() - 30 * 86_400_000 }
  const orders: object[] = []
  const queryAll = (request: { kind: string }) =>
    request.kind === 'accounts'
      ? [account]
      : request.kind === 'trades'
        ? [bought]
        : request.kind === 'orders'
          ? orders
          : []
  const place = vi.fn(async () => ({ ok: true }))
  const dialogs: { run: () => void }[] = []
  const host = {
    ledger: { store: createStore({ version: 1, status: 'ready' }), query: queryAll, queryAll },
    store: { get: () => ({ prefs: { confirmAbove, tradeAccount: 'a1' } }) },
    execution: { place, replayAccount: () => null, tradable: () => true, positions: () => [] },
  } as unknown as PanelHost
  const ctx = {
    instance: { id: 'chart-1', symbol: STOCK },
    settings: { orderQty: 100 },
    openPanelDialog: (_: string, request: { run: () => void }) => dialogs.push(request),
  } as unknown as PanelContext
  const note = vi.spyOn(tradeNotes, 'noteResult')
  const sell = tradeOrderEntries(host, ctx, 10.1, 10, false).find(
    (entry) => entry.type === 'item' && entry.label.startsWith('卖出'),
  )
  if (sell?.type !== 'item') throw new Error('菜单里没有卖出')
  const fillUp = () => orders.push({ accountId: 'a1', instrument: STOCK, side: 'sell', qty: '100', filledQty: '0' })
  return { sell, place, dialogs, note, fillUp }
}

describe('右键菜单打开以后可卖归零', () => {
  it('还能卖时照常下单', () => {
    const { sell, place } = setup('')
    expect(sell.disabled).toBe(false)
    sell.onSelect?.()
    expect(place).toHaveBeenCalledOnce()
  })

  it('点旧菜单的卖出：不下单，写先撤单', async () => {
    const { sell, place, note, fillUp } = setup('')
    fillUp()
    sell.onSelect?.()
    expect(place).not.toHaveBeenCalled()
    expect((await note.mock.calls[0]![1]).message).toContain('撤单')
  })

  it('确认框开着时占满：确认也不下单，写先撤单', async () => {
    const { sell, place, dialogs, note, fillUp } = setup('1')
    sell.onSelect?.()
    expect(dialogs).toHaveLength(1)
    fillUp()
    dialogs[0]!.run()
    expect(place).not.toHaveBeenCalled()
    expect((await note.mock.calls[0]![1]).message).toContain('撤单')
  })
})

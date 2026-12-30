// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import type { Instrument } from '@katanaview/market/instruments'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import * as sources from '../../../connections/sources/data-sources'
import { activateLocale } from '../../../i18n/i18n'
import type { PanelHost } from '../../kit/host'
import * as tradeNotes from '../../kit/order/trade-note'
import type { PanelContext } from '../../kit/types'
import { closeConfirmBlocked, noSellableNote, sellRejection } from '../../ledger-tables/spot-sellable'
import { requestPositionAction } from '../../ledger-tables/position-action'
import { runPartial } from '../../ledger-tables/position-close'
import { noteHiddenSell, selectCursorOrder, tradeLineEntries, tradeOrderEntries } from './trade-menu'
import { POSITION_LINE } from './trade-overlay'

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
  const trades = [bought]
  const orders: object[] = []
  const queryAll = (request: { kind: string }) =>
    request.kind === 'accounts'
      ? [account]
      : request.kind === 'trades'
        ? trades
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
  const fillUp = () =>
    orders.push({
      id: 'other',
      state: 'working',
      accountId: 'a1',
      instrument: STOCK,
      side: 'sell',
      type: 'limit',
      qty: '100',
      filledQty: '0',
    })
  return { sell, place, dialogs, note, fillUp, host, ctx, bought, trades, orders }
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

  it.each(['菜单', '点击'])('%s 确认框开着时占满：确认也不下单，写先撤单', async (entry) => {
    const { sell, place, dialogs, note, fillUp, host, ctx } = setup('1')
    if (entry === '菜单') sell.onSelect()
    else selectCursorOrder(host, ctx, { side: 'sell', orderType: 'limit', price: '10.1' }, 0.01, false)
    expect(dialogs).toHaveLength(1)
    fillUp()
    dialogs[0]!.run()
    expect(place).not.toHaveBeenCalled()
    expect((await note.mock.calls[0]![1]).message).toContain('撤单')
  })
})

/** 持仓 100 股：today 是今天买的（T+1 全锁），否则是隔夜的；pendingSell 时被一张挂着的卖单占满。 */
function heldSetup({ today, pendingSell }: { today: boolean; pendingSell: boolean }) {
  const { host, ctx, note, bought, fillUp, dialogs, trades } = setup('')
  if (today) bought.time = Date.now()
  if (pendingSell) fillUp()
  const close = vi.fn(async () => ({ ok: true }))
  const held = { accountId: 'a1', instrument: STOCK, leg: 'net', qty: '100', avgPrice: '10' }
  Object.assign(host.execution, { close, positions: () => [held] })
  const entry = tradeLineEntries(host, ctx, POSITION_LINE)?.find(
    (item) => item.type === 'item' && item.label === '平仓',
  )
  if (entry?.type !== 'item') throw new Error('持仓线菜单里没有平仓')
  const request = () => requestPositionAction(host, ctx, { accountId: 'a1', instrument: STOCK }, 'close')
  return { entry, close, note, request, dialogs, trades, bought }
}

describe('平仓也是卖出', () => {
  it('持仓全是今天买的：菜单灰着写原因，快捷键和 ✕ 走到这里也不发', async () => {
    const { entry, close, note, request } = heldSetup({ today: true, pendingSell: false })
    expect(entry.disabled).toBe(true)
    expect(entry.hint).toContain('下一个交易日')
    request()
    expect(close).not.toHaveBeenCalled()
    expect((await note.mock.calls[0]![1]).message).toContain('下一个交易日')
  })

  it('品种目录里没有它：平仓也不发，写原因', async () => {
    vi.mocked(sources.knownInstrument).mockReturnValue(undefined)
    const { entry, close, note, request } = heldSetup({ today: false, pendingSell: false })
    expect(entry.disabled).toBe(true)
    expect(entry.hint).toContain('品种目录')
    request()
    expect(close).not.toHaveBeenCalled()
    expect((await note.mock.calls[0]![1]).message).toContain('品种目录')
  })

  it('部分平仓直接交给网关下单，界面不拿可卖数拦（占满的可能是仓位自己的止损）', async () => {
    const plan = { leg: { accountId: 'a1', instrument: STOCK, leg: 'net', qty: '100' }, side: 'sell' } as never
    const { host, place, fillUp } = setup('')
    fillUp()
    expect((await runPartial(host.execution, plan, '50')).ok).toBe(true)
    expect(place).toHaveBeenCalledWith(expect.objectContaining({ side: 'sell', qty: '50', reduceOnly: true }))
  })

  it('买卖条隐藏时按卖出快捷键：一股都卖不了写明原因，能卖、买入不写；都不下单', () => {
    const { host, ctx, note, place, fillUp } = setup('')
    let press!: (message: { type: 'quickTrade'; side: 'buy' | 'sell' }) => void
    Object.assign(host, { link: { subscribe: (_: string, listener: typeof press) => ((press = listener), () => {}) } })
    noteHiddenSell(host, ctx)
    press({ type: 'quickTrade', side: 'sell' })
    fillUp()
    press({ type: 'quickTrade', side: 'buy' })
    expect(note).not.toHaveBeenCalled()
    press({ type: 'quickTrade', side: 'sell' })
    expect(note).toHaveBeenCalledOnce()
    expect(place).not.toHaveBeenCalled()
  })

  it('平仓框确认：普通卖单占满时部分平仓拦、全平放行；止损占满时都放行；目录里查不到都拦', () => {
    const { host, fillUp, orders } = setup('')
    const leg = { accountId: 'a1', instrument: STOCK }
    fillUp()
    expect(closeConfirmBlocked(host, leg, true)).toBe(noSellableNote('reserved'))
    expect(closeConfirmBlocked(host, leg, false)).toBeNull()
    Object.assign(orders[0]!, { type: 'stop', stopPrice: '9.5' })
    for (const partial of [true, false]) expect(closeConfirmBlocked(host, leg, partial)).toBeNull()
    vi.spyOn(sources, 'knownInstrument').mockReturnValue(undefined as never)
    for (const partial of [true, false]) expect(closeConfirmBlocked(host, leg, partial)).toBe(noSellableNote('unknown'))
  })

  it('加密现货同一套：没有持仓、挂满卖单时发出去之前拦；止损占满时部分平仓放行；合约不拦', () => {
    const { host, fillUp, orders } = setup('')
    const coin = 'BTCUSDT.OKX'
    const product = (kind: string) =>
      vi.spyOn(sources, 'knownInstrument').mockReturnValue({ ref: coin, product: kind } as unknown as Instrument)
    const account = host.ledger.queryAll({ kind: 'accounts' })[0] as { paper: { market: string } }
    account.paper.market = 'crypto'
    const sell = { account: 'a1', instrument: coin, side: 'sell' as const }
    const leg = { accountId: 'a1', instrument: coin }
    product('spot')
    expect(sellRejection(host, sell)?.message).toBe(noSellableNote('none'))
    host.execution.positions = () => [{ instrument: coin, qty: '100' }] as never
    expect(sellRejection(host, sell)).toBeNull()
    fillUp()
    Object.assign(orders[0]!, { instrument: coin })
    expect(sellRejection(host, sell)?.message).toBe(noSellableNote('reserved'))
    expect(closeConfirmBlocked(host, leg, true)).toBe(noSellableNote('reserved'))
    Object.assign(orders[0]!, { type: 'stop', stopPrice: '9.5' })
    expect(closeConfirmBlocked(host, leg, true)).toBeNull()
    product('perp')
    expect(sellRejection(host, sell)).toBeNull()
  })

  it('隔夜的和今天买的都有：入口能点，打开平仓框选部分平仓，不直接全平', () => {
    const { entry, close, request, dialogs, trades, bought } = heldSetup({ today: false, pendingSell: false })
    trades.push({ ...bought, time: Date.now() })
    expect(entry.disabled).toBe(false)
    request()
    expect(close).not.toHaveBeenCalled()
    expect(dialogs).toHaveLength(1)
  })

  it('隔夜的能平；被挂单占满也能平：网关会先撤挂单再卖', () => {
    for (const pendingSell of [false, true]) {
      const { entry, close, request } = heldSetup({ today: false, pendingSell })
      expect(entry.disabled).toBe(false)
      request()
      expect(close).toHaveBeenCalledOnce()
    }
  })
})

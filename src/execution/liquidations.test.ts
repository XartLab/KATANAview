// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type Order } from '@katanaview/ledger'
import { createStore } from '@tanstack/react-store'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import '../i18n/test-locale'
import { orderKindText, tradeSideText } from '../panels/ledger-tables/ledger-view'
import { liquidationText } from '../shell/alerts/liquidation-notice'
import { watchLiquidations, type LiquidationNotice } from './liquidations'

const PERP = 'BTCUSDT-PERP.OKX'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

async function setup() {
  let id = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => 1000,
    newId: () => `l${++id}`,
  })
  await ledger.ready
  const write = ledger.claimAdapter('replay')
  const run = (request: Parameters<typeof ledger.action>[0]) => {
    const result = write(request)
    if (!result.ok) throw new Error(JSON.stringify(result.message))
    return result
  }
  run({
    type: 'instrument.upsert',
    spec: { ref: PERP, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '1', qtyStep: '1' },
  })
  const account = run({ type: 'account.create', name: '练习', currency: 'USDT', source: 'paper' }).id!
  const add = (over: Record<string, unknown> = {}) =>
    run({
      type: 'order.add',
      account,
      orders: [
        {
          instrument: PERP,
          side: 'sell',
          type: 'market',
          qty: '2',
          state: 'filled',
          filledQty: '2',
          avgPrice: '90',
          createdAt: 300,
          endedAt: 300,
          liquidation: { mark: '90', source: 'mark' },
          comment: '强平',
          ...over,
        },
      ],
    } as Parameters<typeof ledger.action>[0])
  const store = createStore({ ledgerSynced: false })
  const told: LiquidationNotice[] = []
  const stop = watchLiquidations(ledger, { store } as unknown as Parameters<typeof watchLiquidations>[1], (notice) =>
    told.push(notice),
  )
  return { ledger, account, add, store, told, stop }
}

it('页面打开时已有的不响；新的一次强平连着几张单只响一次；普通单不响', async () => {
  const { add, store, told, stop } = await setup()
  add()
  store.setState(() => ({ ledgerSynced: true }))
  vi.advanceTimersByTime(1000)
  expect(told).toEqual([])
  add({ liquidation: undefined })
  vi.advanceTimersByTime(1000)
  expect(told).toEqual([])
  add()
  add({ side: 'buy' })
  vi.advanceTimersByTime(1000)
  expect(told.map((notice) => notice.orders.length)).toEqual([2])
  // 台账再变也不重复响
  add({ liquidation: undefined })
  vi.advanceTimersByTime(1000)
  expect(told).toHaveLength(1)
  add()
  stop()
  vi.advanceTimersByTime(1000)
  expect(told).toHaveLength(1)
})

it('服务换了一份库：里面已有的强平不当成新的', async () => {
  const { add, store, told } = await setup()
  store.setState(() => ({ ledgerSynced: true }))
  store.setState(() => ({ ledgerSynced: false }))
  add()
  store.setState(() => ({ ledgerSynced: true }))
  vi.advanceTimersByTime(1000)
  expect(told).toEqual([])
})

it('提示、委托、成交都写「强平」', async () => {
  const { ledger, account, add } = await setup()
  add()
  const orders = ledger.queryAll({ kind: 'orders' }) as Order[]
  expect(liquidationText(ledger, { accountId: account, orders })).toEqual({
    title: '模拟盘强平：BTCUSDT.P 多 2',
    text: '练习 · 强平',
  })
  expect(orderKindText(orders[0]!)).toBe('强平卖出')
  expect(orderKindText({ ...orders[0]!, liquidation: undefined })).toBe('卖出市价')
  expect(tradeSideText({ side: 'buy', pricing: { basis: 'liquidation', raw: '90', slippageBps: '0' } })).toBe(
    '强平买入',
  )
})

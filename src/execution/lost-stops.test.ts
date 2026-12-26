// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, RESTART_LOST } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { watchLostStops } from './lost-stops'

const PERP = 'BTCUSDT-PERP.OKX'

async function setup(comment: string) {
  let id = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => 1000,
    newId: () => `l${++id}`,
  })
  await ledger.ready
  // 模拟账户和挂着的单只有网关的适配器能写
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
  const trade = (side: 'buy' | 'sell', time: number) =>
    run({
      type: 'trade.add',
      account,
      trades: [{ instrument: PERP, side, qty: '1', price: '100', time }],
    } as Parameters<typeof ledger.action>[0])
  const stop = (state: 'canceled' | 'working', note: string, at: number) =>
    expect(
      write({
        type: 'order.add',
        account,
        orders: [
          {
            instrument: PERP,
            side: 'sell',
            type: 'stop',
            qty: '1',
            stopPrice: '90',
            state,
            createdAt: at,
            ...(state === 'canceled' ? { endedAt: at } : {}),
            comment: note,
          },
        ],
      }),
    ).toMatchObject({ ok: true })
  trade('buy', 100)
  stop('canceled', comment, 200)
  const told: string[] = []
  return { told, trade, stop, watch: () => watchLostStops(ledger, (lost) => told.push(lost.order.stopPrice!)) }
}

describe('重启丢掉的止损', () => {
  it('仓位还开着、没有别的止损时提醒一次', async () => {
    const { told, watch, trade } = await setup(`${RESTART_LOST}找不到这张单的下单意图`)
    watch()
    trade('buy', 300)
    expect(told).toEqual(['90'])
  })
  it('已经补上止损、仓位是后来重开的、用户自己撤的，都不提醒', async () => {
    const restored = await setup(`${RESTART_LOST}找不到`)
    restored.stop('working', '', 300)
    restored.watch()
    const reopened = await setup(`${RESTART_LOST}找不到`)
    reopened.trade('sell', 300)
    reopened.trade('buy', 400)
    reopened.watch()
    const byUser = await setup('已撤销')
    byUser.watch()
    expect([restored.told, reopened.told, byUser.told]).toEqual([[], [], []])
  })
})

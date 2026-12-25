// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { describe, expect, it } from 'vite-plus/test'
import { engineCheckOrder, tradedByEngine, type ManualOrder } from './manual-check.ts'

const snapshot = (engine: object, instances: object[] = []) =>
  ({
    engine: { exec: 'okx-demo', venue: 'OKX', ...engine },
    instances,
    instruments: [{ instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '0.01' }],
  }) as unknown as EngineSnapshot
const okx = (uid: string, env = 'demo') => ({ id: `a-${uid}`, name: uid, external: { ref: `okx:${uid}:${env}` } })
const order: ManualOrder = {
  account: okx('u1'),
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'sell',
  qty: '0.03',
  price: null,
  stopPrice: null,
  reduceOnly: true,
}

describe('手动单归不归引擎管', () => {
  it('快照带 uid 就按它认；没带时同环境的 OKX 账户都算', () => {
    expect(tradedByEngine(snapshot({ accountUid: 'u1' }), okx('u1'))).toBe(true)
    expect(tradedByEngine(snapshot({ accountUid: 'u1' }), okx('u2'))).toBe(false)
    expect(tradedByEngine(snapshot({}), okx('u2'))).toBe(true)
    expect(tradedByEngine(snapshot({}), okx('u2', 'live'))).toBe(false)
  })

  it('本机撮合和回放不碰交易所账户；实例点名的账户算', () => {
    expect(tradedByEngine(snapshot({ exec: 'sandbox' }), okx('u1'))).toBe(false)
    const paper = { id: 'p1', name: '模拟', external: null }
    expect(tradedByEngine(snapshot({}), paper)).toBe(false)
    expect(tradedByEngine(snapshot({}, [{ account: '模拟' }]), paper)).toBe(true)
  })
})

describe('换成引擎的写法', () => {
  it('品种换成引擎的 id，数量换成张，只减仓标记带上', () => {
    expect(engineCheckOrder(snapshot({}), order)).toEqual({
      instrument: 'BTC-USDT-SWAP.OKX',
      side: 'SELL',
      quantity: '3',
      price: null,
      trigger_price: null,
      reduce_only: true,
    })
  })

  it('引擎没装的品种换不了', () => {
    expect(engineCheckOrder(snapshot({}), { ...order, instrument: 'ETHUSDT-PERP.OKX' })).toBeNull()
  })
})

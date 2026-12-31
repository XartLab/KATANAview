// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { dec, twapPlan } from '@katanaview/ledger'
import { newSlice, validSlice, simulation } from './slice.ts'
import type { EngineOrder } from './matching.ts'

it('TWAP 在约定时刻只推进一片，部分成交和重启后保留真实分片与改价，末片用余量', () => {
  const method = { kind: 'twap', szLimit: '2', timeInterval: '5', pxSpread: '1', pxLimit: '0' } as const
  const run = newSlice(method, '5', '1', 100)
  expect(run.endsAt).toBe(15100)
  expect(twapPlan('5', '2', '1', '5')).toMatchObject({ count: 3, size: '2', tail: '1', duration: 15000 })
  expect(twapPlan('5', '2', '1', '0.5')).toBeNull()
  expect(twapPlan('5', '0.2', '1', '5')).toBeNull()
  expect(twapPlan('5', '2', '1', '999999999999999')).toBeNull()
  const order: EngineOrder = {
    id: 'p',
    qty: dec('5'),
    side: 'buy',
    type: 'limit',
    filled: dec('0'),
    limit: null,
    stop: null,
    triggered: false,
    activeFrom: 100,
    seq: 1,
  }
  let algo = simulation(run, order, false, dec('1'), dec('1'))
  const tick = (time: number) => algo.advance(time, dec('101'), dec('100'), dec('101'))
  const fill = (n: string) => {
    order.filled = order.filled.plus(n)
    algo.fill(dec(n))
  }
  expect(tick(102)).toBe('live')
  fill('1')
  expect(tick(5200)).toBe('live')
  expect(algo.room().toFixed()).toBe('1')
  expect(algo.snapshot(true).piece).toMatchObject({ no: 1, firstPrice: '100', price: '101', changes: 1, openedAt: 102 })
  fill('1')
  expect(tick(5201)).toBe('live')
  expect(algo.snapshot(true).completed).toMatchObject([{ no: 1, filledQty: '2', open: false }])
  algo = simulation(algo.snapshot(true), order, false, dec('1'), dec('1'))
  fill('2')
  expect(tick(10000)).toBe('wait')
  expect(tick(10101)).toBe('live')
  expect(algo.snapshot(false)).toMatchObject({
    completed: [
      { no: 1, openedAt: 102 },
      { no: 2, openedAt: 5201 },
    ],
    piece: { no: 3, qty: '1', openedAt: 10101, filledQty: '0', open: false },
  })
})
it('冰山每笔下限不合步长时拒绝，TWAP 平均每笔仍向下取整', () => {
  const spec = {
    ...BTC_PERP,
    qtyStep: '0.01',
    tickSize: '0.1',
    minQty: '0.01',
    rev: 0,
    deletedAt: null,
    allowShort: true,
  }
  const iceberg = { kind: 'smart_iceberg', szLimit: '0.029', lmtOrderNumber: '3', aggressiveness: 'mid' } as const
  expect(validSlice('0.10', iceberg, spec, null)).toBe(false)
  expect(validSlice('0.10', { ...iceberg, szLimit: '0.03' }, spec, null)).toBe(true)
  const twap = { kind: 'twap', szLimit: '0.029', pxLimit: '0', timeInterval: '5', pxSpread: '0' } as const
  expect(validSlice('0.10', twap, spec, null)).toBe(true)
  expect(newSlice(twap, '0.10', spec.qtyStep, 0).method).toMatchObject({ szLimit: '0.02' })
})

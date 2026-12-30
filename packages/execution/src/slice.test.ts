// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { newSlice, validSlice } from './slice.ts'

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

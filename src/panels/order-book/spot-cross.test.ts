// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect } from 'vite-plus/test'
import { loadSimDirectory } from '@katanaview/market/sim'
import { spotCross, canCross, copyDepth } from './spot-cross'

const now = Date.UTC(2026, 11, 31, 3)
const directory = loadSimDirectory({ now: () => now }).instruments
const venue = (base: string) => directory.find((s) => s.base === base && s.product === 'spot')!
const first = {
  instrument: venue('SIM3'),
  book: {
    time: now,
    bids: new Map([
      [99, 5],
      [100, 1],
    ]),
    asks: new Map([[101, 1]]),
  },
}
const second = {
  instrument: venue('SIM4'),
  book: {
    time: now,
    bids: new Map([[1, 100]]),
    asks: new Map([
      [4, 60],
      [2, 50],
    ]),
  },
}
it('先吃最优档，每段用实际收到的金额换出，扣费后按步长向下取整', () => {
  const r = spotCross(first, second, '2', '100', now)
  expect(r).toMatchObject({
    issue: null,
    sell: { count: 2, spent: '2', received: '197.01', fee: '1.99', left: '0', price: '99.5' },
    buy: { count: 2, spent: '196.8', received: '73.458', fee: '0.742', left: '0.21' },
  })
  const back = spotCross(second, first, '50', '0', now)
  expect(back).toMatchObject({ issue: null, sell: { received: '50' }, buy: { received: '0.495', left: '0.005' } })
})
it('一段深度不足或另一段没有对手盘，不能凭空完成剩余兑换', () => {
  const copy = copyDepth(second.book)
  copy.asks.clear()
  expect(spotCross(first, { ...second, book: copy }, '8', '0', now)).toMatchObject({
    sell: { left: '2', received: '595' },
    buy: { spent: '0', left: '595', received: '0' },
    rate: null,
  })
  expect(spotCross(first, second, '8', '0', now)).toMatchObject({
    sell: { left: '2' },
    buy: { left: '255', received: '110' },
  })
  expect(
    spotCross(first, { ...second, instrument: { ...second.instrument, minQty: 100 } }, '1', '0', now),
  ).toMatchObject({ buy: { below: true, received: '0', left: '100' } })
})
it('不同场所、衍生品、延时、倒挂、过期或缺快照都不能报价', () => {
  for (const patch of [
    { venue: 'OTHER' },
    { quote: 'CNY' },
    { product: 'perp' as const },
    { delaySeconds: 10 },
    { unitOfMeasure: 'other' },
  ])
    expect(canCross(first.instrument, { ...second.instrument, ...patch })).toBe(false)
  expect(spotCross(first, second, '2', '0', now + 5001).issue).toBe('stale')
  expect(spotCross(first, { ...second, book: { ...second.book, time: null } }, '2', '0', now).issue).toBe('waiting')
  expect(spotCross(first, { ...second, book: { ...second.book, bids: new Map([[2, 50]]) } }, '2', '0', now).issue).toBe(
    'invalid',
  )
  expect(spotCross(first, second, '2', '10000', now).issue).toBe('input')
})

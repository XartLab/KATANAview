// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Instrument } from '@katanaview/market/instruments'
import * as sources from '../../connections/sources/data-sources'
import { tradeQty } from '../chart/trade/trade-actions'
import { defaultQty, qtyText } from '../kit/order/order-qty'
import { orderContracts, unitsOf } from '../kit/order/order-ticket-qty'
import { catalogTicketSpec } from './ticket-spec'

// OKX 的 BTC 永续：1 张 = 0.01 BTC，最小 0.01 张 = 0.0001 BTC（ctVal、lotSz，品种目录里已折成币）
const BTC: Instrument = {
  ref: 'BTCUSDT-PERP.OKX',
  code: 'BTCUSDT',
  symbol: 'BTCUSDT.P',
  venue: 'OKX',
  category: 'crypto',
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  precision: 1,
  tickSize: 0.1,
  minQty: 0.0001,
  qtyStep: 0.0001,
  contractMultiplier: 1,
  unitOfMeasureQty: 0.01,
}
const now = Date.UTC(2026, 11, 26)
const request = (typed: string, unit: 'contract' | 'base' | 'notional') => {
  const spec = catalogTicketSpec(BTC, now)
  const basis = {
    contractSize: spec.contractSize,
    faceValue: spec.faceValue ?? null,
    margin: true,
    price: '50000',
    leverage: 10,
  }
  return orderContracts(typed, unit, basis, spec.qtyStep)?.toFixed()
}
afterEach(() => vi.restoreAllMocks())

describe('下单面板的品种规格（回放、模拟盘、交易所账户同一份）', () => {
  it('OKX 的 BTC 永续：1 张是 0.01 BTC，不是 1 BTC；币、名义价值换算到同一个数', () => {
    expect(request('1', 'contract')).toBe('0.01')
    expect(request('0.01', 'base')).toBe('0.01')
    expect(request('500', 'notional')).toBe('0.01')
  })

  it('目录没给一张多大：没有面值，「张」不能选', () => {
    const { unitOfMeasureQty: _u, contractMultiplier: _m, ...plain } = BTC
    const spec = catalogTicketSpec(plain, now)
    expect(spec.faceValue).toBeUndefined()
    expect(unitsOf(true, spec.faceValue !== undefined)).not.toContain('contract')
  })

  it('没填数量：下单面板和图上的买卖按钮、右键都用最小下单量，写出来带币名', () => {
    vi.spyOn(sources, 'knownInstrument').mockReturnValue(BTC)
    expect(defaultQty(BTC.ref, catalogTicketSpec(BTC, now).minQty)).toBe('0.0001')
    expect(tradeQty(0, BTC.ref)).toBe('0.0001')
    expect(qtyText(tradeQty(1, BTC.ref), BTC.ref)).toBe('1 BTC')
  })
})

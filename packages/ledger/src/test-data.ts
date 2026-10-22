// SPDX-License-Identifier: AGPL-3.0-only
// 测试数据：固定的几笔成交、品种规格，只给测试用，不进正式构建（依赖规则 no-test-data-in-product 拦产品代码引入它）。
// 台账和 AGENTS.md 一样不画假数据：产品里没有任何样本账户、样本成交。
import type { Fee, InstrumentSpec, Side } from './types.ts'
import type { FillIn, SpecIn } from './pairing.ts'

export const T0 = Date.UTC(2026, 9, 1, 0, 0, 0)

/** 币安 U 本位永续风格：数量是币数，乘数 1，最小价位 0.1。 */
export const PERP: SpecIn = {
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  allowShort: true,
}
export const SPOT: SpecIn = {
  kind: 'spot',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  contractSize: '1',
  allowShort: false,
}
/** 股指期货：乘数 300。 */
export const INDEX_FUTURE: SpecIn = {
  kind: 'future',
  base: 'IF',
  quote: 'CNY',
  tickSize: '0.2',
  contractSize: '300',
  allowShort: true,
}
export const STOCK: SpecIn = {
  kind: 'stock',
  base: '600000',
  quote: 'CNY',
  tickSize: '0.01',
  contractSize: '1',
  allowShort: false,
}
/** 币本位反向合约：面值 100 美元，盈亏用基础币。 */
export const INVERSE: SpecIn = {
  kind: 'inverse',
  base: 'BTC',
  quote: 'USD',
  tickSize: '0.5',
  contractSize: '100',
  allowShort: true,
}

export const usdt = (amount: string): Fee => ({ kind: 'commission', amount, currency: 'USDT' })

export function fill(
  id: string,
  side: Side,
  qty: string,
  price: string,
  minutes: number,
  extra: Partial<FillIn> = {},
): FillIn {
  return {
    id,
    kind: 'fill',
    side,
    qty,
    price,
    time: T0 + minutes * 60_000,
    seq: Number(id.replace(/\D/g, '')) || 0,
    fees: [],
    ...extra,
  }
}

export const specOf = (ref: string, spec: SpecIn, extra: Partial<InstrumentSpec> = {}): InstrumentSpec => ({
  ref,
  ...spec,
  qtyStep: '0',
  rev: 0,
  deletedAt: null,
  ...extra,
})

/** 币安永续风格的规格输入（InstrumentInput）：给动作用。 */
export const BTC_PERP = {
  ref: 'BTCUSDT.P@binance',
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.001',
} as const
export const ETH_PERP = { ...BTC_PERP, ref: 'ETHUSDT.P@binance', base: 'ETH', tickSize: '0.01' } as const

export const trade = (
  minutes: number,
  side: 'buy' | 'sell',
  qty: string,
  price: string,
  extra: Record<string, unknown> = {},
) => ({ instrument: BTC_PERP.ref, side, qty, price, time: T0 + minutes * 60_000, ...extra })

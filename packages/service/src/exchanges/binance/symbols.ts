// SPDX-License-Identifier: AGPL-3.0-only
// 币安的品种：交易所代码与我们的 ref 互转，exchangeInfo 的一行换成品种目录的一项（Instrument）。
// ref 规则照模拟市场与 TradingView：现货 BTCUSDT@binance，U 本位永续加 .P（BTCUSDT.P@binance）。

import type { Instrument } from '@katanaview/market'

export type BinanceProduct = 'spot' | 'perp'

export const VENUE = 'binance'
/** 币安上线最早的现货品种（BTCUSDT）是 2017-08-17；做回放选日期的下限用，币安现在不声明回放。 */
export const FIRST_TIME = Date.UTC(2017, 7, 17)

/** 交易所代码只认大写字母与数字（拼进请求地址与流名之前先过这一关）。 */
const SYMBOL = /^[A-Z0-9]{1,24}$/

export const refOf = (product: BinanceProduct, symbol: string): string =>
  `${symbol}${product === 'perp' ? '.P' : ''}@${VENUE}`

/** ref 拆回（产品，交易所代码）；不是币安的 ref 或代码不合法返回 null。 */
export function parseRef(ref: string): { product: BinanceProduct; symbol: string } | null {
  const at = ref.lastIndexOf('@')
  if (at <= 0 || ref.slice(at + 1) !== VENUE) return null
  const code = ref.slice(0, at)
  const perp = code.endsWith('.P')
  const symbol = perp ? code.slice(0, -2) : code
  return SYMBOL.test(symbol) ? { product: perp ? 'perp' : 'spot', symbol } : null
}

/** "0.01000000" → 2，"1.00000000" → 0，"0.10" → 1：价格显示几位小数（跟 TradingView 一样按最小价位，不按交易所报的价格精度）。 */
export function decimalsOf(step: string): number {
  const [, fraction = ''] = step.split('.')
  return fraction.replace(/0+$/, '').length
}

type Filter = { filterType?: string; tickSize?: string; stepSize?: string; minQty?: string }

export type RawSymbol = {
  symbol?: unknown
  status?: unknown
  baseAsset?: unknown
  quoteAsset?: unknown
  isSpotTradingAllowed?: unknown
  contractType?: unknown
  underlyingType?: unknown
  filters?: unknown
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** 一行 exchangeInfo 换成品种；不在交易、不是这个产品要的、缺字段的返回 null（目录只放现在能交易的）。 */
export function toInstrument(raw: RawSymbol, product: BinanceProduct): Instrument | null {
  const symbol = text(raw.symbol)
  const base = text(raw.baseAsset)
  const quote = text(raw.quoteAsset)
  if (!symbol || !base || !quote || !SYMBOL.test(symbol) || raw.status !== 'TRADING') return null
  if (product === 'spot' && raw.isSpotTradingAllowed !== true) return null
  // U 本位只要永续；交割合约不是这一版要的。underlyingType 是 COIN 的才是加密货币（股票、商品类永续另有分类，目录还没有位置放，先不收）。
  if (product === 'perp' && (raw.contractType !== 'PERPETUAL' || (raw.underlyingType ?? 'COIN') !== 'COIN')) return null
  const filters = Array.isArray(raw.filters) ? (raw.filters as Filter[]) : []
  const tick = Number(filters.find((item) => item.filterType === 'PRICE_FILTER')?.tickSize)
  const lot = filters.find((item) => item.filterType === 'LOT_SIZE')
  if (!(tick > 0)) return null
  const step = Number(lot?.stepSize)
  const minQty = Number(lot?.minQty)
  const tickText = filters.find((item) => item.filterType === 'PRICE_FILTER')!.tickSize!
  return {
    ref: refOf(product, symbol),
    code: product === 'perp' ? `${symbol}.P` : symbol,
    symbol,
    venue: VENUE,
    category: 'crypto',
    product,
    base,
    quote,
    precision: decimalsOf(tickText),
    tickSize: tick,
    ...(step > 0 ? { qtyStep: step } : {}),
    ...(minQty > 0 ? { minQty } : {}),
  }
}

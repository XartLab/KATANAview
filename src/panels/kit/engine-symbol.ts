// SPDX-License-Identifier: AGPL-3.0-only
import { nativeOkxSymbol } from '@katanaview/market/wire/engine'
import type { Instrument } from '@katanaview/market/instruments'
import { boardOf } from '@katanaview/market/rules'
import { formatSymbolRef, isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'

/** 引擎的品种号换成台账和界面用的品种引用。 */
export function symbolRef(id: string): string {
  const match = nativeOkxSymbol(id)
  return match ? formatSymbolRef(match.base + match.quote, 'OKX', match.perp ? 'perp' : 'spot') : id
}

export type EngineDirectory = ReadonlyMap<string, Pick<Instrument, 'ref' | 'category' | 'product' | 'base' | 'quote'>>
type Terms = { kind: 'spot' | 'stock' | 'linear' | 'inverse'; base: string; quote: string }

// 品种号按引擎协议转换。其它行情源用目录的完整品种号匹配，证券只认明确的股票分类或交易规则支持的代码段。
export function engineTerms(id: string, directory?: EngineDirectory): Terms | null {
  const match = nativeOkxSymbol(id)
  if (match) {
    const { base, quote, perp } = match
    if (!base || !quote || !['USDT', 'USDC', 'USD'].includes(quote)) return null
    return { kind: perp ? (quote === 'USD' ? 'inverse' : 'linear') : 'spot', base, quote }
  }
  const { venue, code } = parseSymbolRef(id)
  const item = directory?.get(id)
  if (item && item.ref !== id) return null
  if (venue && isCnVenue(venue.id) && boardOf(venue.id, code) && id === code + '.' + venue.id) {
    if (item && (item.category !== 'stocks' || item.quote !== 'CNY' || item.product !== 'spot')) return null
    return { kind: 'stock', base: code, quote: 'CNY' }
  }
  if (!item || !item.base || !item.quote) return null
  const { category, product, base, quote } = item
  if (category === 'stocks' && product === 'spot') return { kind: 'stock', base, quote }
  if (category !== 'crypto') return null
  if (product === 'spot') return { kind: 'spot', base, quote }
  if (product === 'perp' && ['USDT', 'USDC'].includes(quote)) return { kind: 'linear', base, quote }
  return null
}

// 实例可能同时有人民币、美元等不同计价币，不能只取第一个品种。
export function commonQuote(ids: readonly string[], directory?: EngineDirectory) {
  const currencies = new Set(ids.map((id) => engineTerms(id, directory)?.quote))
  return currencies.size === 1 ? ([...currencies][0] ?? null) : null
}

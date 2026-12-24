// SPDX-License-Identifier: AGPL-3.0-only
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import type { Instrument } from '@katanaview/market/instruments'
import { rulesFor } from '@katanaview/market/rules'

// #2396：沪深北只看行情和回放。按品种 id 判断，账户已开、目录未就绪时也不挂载交易表单。
// #3044（对齐卡，用户定）：下单账户是 A 股模拟盘账户时例外，沪深北的股票能在模拟盘里练习（次日开盘、今日收盘、按金额）；回放与别的账户照旧不出入口。
export function ticketReadOnly(symbol: string | null, replaySymbol?: string | null, asharePaper = false) {
  if (asharePaper && !replaySymbol) return false
  return [symbol, replaySymbol].some((ref) => ref && isCnVenue(parseSymbolRef(ref).venue?.id ?? ''))
}

// 行情目录里能搜到的证券不应被当作加密品种；沪深北的股票归 A 股模拟盘（#3044）。
export function paperMarketFor(instrument: Pick<Instrument, 'venue' | 'category'>): 'ashare' | 'crypto' | null {
  if (isCnVenue(instrument.venue)) return instrument.category === 'stocks' ? 'ashare' : null
  return instrument.category === 'crypto' ? 'crypto' : null
}

// 最小申报数量和递增单位可能不同，例如科创板。只用于票据预填，最终由网关校验。
export function ticketLot(instrument: Instrument, now: number) {
  const lot =
    instrument.category === 'stocks' && isCnVenue(instrument.venue) ? rulesFor(instrument, now)?.lot : undefined
  const min = instrument.minQty ?? lot?.min
  return {
    qtyStep: String(instrument.qtyStep ?? lot?.step ?? 0),
    ...(min === undefined ? {} : { minQty: String(min) }),
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import type { Instrument } from '@katanaview/market/instruments'
import { rulesFor } from '@katanaview/market/rules'

// #2396：沪深北只看行情和回放。按品种 id 判断，账户已开、目录未就绪时也不挂载交易表单。
export function ticketReadOnly(symbol: string | null, replaySymbol?: string | null) {
  return [symbol, replaySymbol].some((ref) => ref && isCnVenue(parseSymbolRef(ref).venue?.id ?? ''))
}

// 行情目录里能搜到的证券不应被当作加密品种。
export function paperMarketFor(instrument: Pick<Instrument, 'venue' | 'category'>): 'crypto' | null {
  return instrument.category === 'crypto' && !isCnVenue(instrument.venue) ? 'crypto' : null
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

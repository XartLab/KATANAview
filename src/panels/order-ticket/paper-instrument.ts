// SPDX-License-Identifier: AGPL-3.0-only
import { isCnVenue } from '@katanaview/market/catalog'
import type { Instrument } from '@katanaview/market/instruments'
import { rulesFor } from '@katanaview/market/rules'

// 本机模拟盘只有这两种资金账本。行情目录里能搜到的指数、海外股票不应被当作加密品种。
export function paperMarketFor(instrument: Pick<Instrument, 'venue' | 'category'>) {
  if (instrument.category === 'stocks' && isCnVenue(instrument.venue)) return 'ashare'
  return instrument.category === 'crypto' ? 'crypto' : null
}

// 最小申报数量和递增单位可能不同，例如科创板。只用于票据预填，最终由网关校验。
export function ticketLot(instrument: Instrument, now: number) {
  const lot = paperMarketFor(instrument) === 'ashare' ? rulesFor(instrument, now)?.lot : undefined
  const min = instrument.minQty ?? lot?.min
  return {
    qtyStep: String(instrument.qtyStep ?? lot?.step ?? 0),
    ...(min === undefined ? {} : { minQty: String(min) }),
  }
}

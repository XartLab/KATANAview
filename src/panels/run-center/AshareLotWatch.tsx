// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'
import { now as clockNow } from '../../connections/clock'
import { useTradeQuote } from '../../connections/sources/trade-quote'
import { useNow } from '../../ui/use-now'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { ashareInstrumentOf, boardLot, type BoardLot } from './ashare-launch'

export type LotQuote = { ref: string; lot: BoardLot | null; price: number | null }

/** 盯这只票的一手和现价（只认实时推来的价），变了交给表单；不画东西。单独成组件是为了只在 A 股节点上订阅行情。 */
export function AshareLotWatch({ symbol, onChange }: { symbol: string; onChange: (next: LotQuote) => void }) {
  const resolved = useResolvedSymbol(symbol)
  const traded = useTradeQuote(symbol, resolved.state === 'ready' ? resolved.source : null)
  const now = useNow(60_000, clockNow)
  const instrument = resolved.state === 'ready' ? resolved.instrument : ashareInstrumentOf(symbol)
  const lot = instrument ? boardLot(instrument, now) : null
  const price = traded.quote?.last ?? null
  const min = lot?.min
  const step = lot?.step
  const limit = lot?.limitPercent
  useEffect(() => {
    onChange({
      ref: symbol,
      lot: min === undefined || step === undefined ? null : { min, step, limitPercent: limit ?? null },
      price,
    })
  }, [symbol, min, step, limit, price, onChange])
  return null
}

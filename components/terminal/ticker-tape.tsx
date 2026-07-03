'use client'

import { fmtPct, fmtPrice, type IndexQuote } from '@/lib/market-data'

function TapeItems({ indices, keyPrefix }: { indices: IndexQuote[]; keyPrefix: string }) {
  return (
    <>
      {indices.map((ix) => {
        const up = ix.changePct >= 0
        return (
          <span className="tape-item md-typescale-label-large" key={`${keyPrefix}-${ix.symbol}`}>
            <span className="tape-name">{ix.name}</span>
            <span className="tape-price">{fmtPrice(ix.price)}</span>
            <span className={up ? 'value-up' : 'value-down'}>
              {up ? '▲' : '▼'} {fmtPct(ix.changePct)}
            </span>
          </span>
        )
      })}
    </>
  )
}

export function TickerTape({ indices }: { indices: IndexQuote[] }) {
  return (
    <div className="ticker-tape" role="marquee" aria-label="全球指数行情">
      <div className="tape-track">
        <TapeItems indices={indices} keyPrefix="a" />
        <TapeItems indices={indices} keyPrefix="b" />
      </div>
    </div>
  )
}

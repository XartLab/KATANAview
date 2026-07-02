'use client'

import { useKdSubscription, usePanelSymbol } from '@/lib/kd-feed/provider'
import { getMeta } from '@/lib/kd-feed/fixtures'
import { fmtPrice } from '@/lib/market-data'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'

export function OrderbookPanel({ params }: PanelComponentProps) {
  const symbol = usePanelSymbol(params.symbol as string | undefined)
  const book = useKdSubscription({ channel: 'orderbook.l2', symbol })
  const meta = getMeta(symbol)
  const dp = meta.tick < 1 ? 2 : 1

  if (!book) return <div className="dk-body dk-empty">等待盘口…</div>

  const maxCum = Math.max(
    book.bids[book.bids.length - 1]?.cumulative ?? 1,
    book.asks[book.asks.length - 1]?.cumulative ?? 1,
  )
  const rows = 10
  const imbPct = Math.round(((book.imbalance + 1) / 2) * 100)

  return (
    <div className="dk-body dk-scroll orderbook">
      <div className="ob-side ob-asks">
        {book.asks.slice(0, rows).reverse().map((lvl, i) => (
          <div className="ob-row" key={`a${i}`}>
            <span className="ob-depth ask" style={{ width: `${(lvl.cumulative / maxCum) * 100}%` }} />
            <span className="ob-size mono">{lvl.size}</span>
            <span className="ob-price mono value-down">{lvl.price.toFixed(dp)}</span>
          </div>
        ))}
      </div>

      <div className="ob-mid">
        <span className="ob-spread mono">价差 {fmtPrice(book.spread)}</span>
        <div className="ob-imbalance" title={`买盘占优 ${imbPct}%`}>
          <span className="ob-imb-fill" style={{ width: `${imbPct}%` }} />
        </div>
        <span className="ob-mid-px mono">{fmtPrice(book.midpoint)}</span>
      </div>

      <div className="ob-side ob-bids">
        {book.bids.slice(0, rows).map((lvl, i) => (
          <div className="ob-row" key={`b${i}`}>
            <span className="ob-depth bid" style={{ width: `${(lvl.cumulative / maxCum) * 100}%` }} />
            <span className="ob-size mono">{lvl.size}</span>
            <span className="ob-price mono value-up">{lvl.price.toFixed(dp)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

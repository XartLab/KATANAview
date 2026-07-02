'use client'

import { useKdFeed, useKdQuotes } from '@/lib/kd-feed/provider'
import { SYMBOLS } from '@/lib/kd-feed/fixtures'
import { fmtChange, fmtPct, fmtPrice } from '@/lib/market-data'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'

const WATCH = Object.keys(SYMBOLS)

export function WatchlistPanel({ params }: PanelComponentProps) {
  const { activeSymbol, setActiveSymbol } = useKdFeed()
  const quotes = useKdQuotes(WATCH)
  const focus = (params.symbol as string) || activeSymbol

  return (
    <div className="dk-body dk-scroll">
      <table className="dk-table watchlist-table">
        <thead>
          <tr>
            <th className="col-sym">标的</th>
            <th className="num">最新</th>
            <th className="num">涨跌</th>
            <th className="num">幅度</th>
          </tr>
        </thead>
        <tbody>
          {WATCH.map((sym) => {
            const q = quotes[sym]
            const meta = SYMBOLS[sym]
            const up = q ? q.change >= 0 : true
            return (
              <tr
                key={sym}
                className={sym === focus ? 'is-active' : undefined}
                onClick={() => setActiveSymbol(sym)}
              >
                <td className="col-sym">
                  <span className="sym-code">{sym}</span>
                  <span className="sym-name">{meta.name}</span>
                </td>
                <td className="num mono">{q ? fmtPrice(q.last) : '—'}</td>
                <td className={`num mono ${up ? 'value-up' : 'value-down'}`}>
                  {q ? fmtChange(q.change) : '—'}
                </td>
                <td className={`num mono ${up ? 'value-up' : 'value-down'}`}>
                  {q ? fmtPct(q.changePct) : '—'}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

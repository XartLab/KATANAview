'use client'

import { useRef } from 'react'
import {
  fmtChange,
  fmtPct,
  fmtPrice,
  fmtVolume,
  type Quote,
} from '@/lib/market-data'

export function Watchlist({
  quotes,
  selected,
  onSelect,
}: {
  quotes: Quote[]
  selected: string
  onSelect: (symbol: string) => void
}) {
  // 记录上一轮价格，用于闪烁方向
  const prevRef = useRef<Record<string, number>>({})
  const directions: Record<string, 'up' | 'down' | 'flat'> = {}
  for (const q of quotes) {
    const prev = prevRef.current[q.symbol]
    directions[q.symbol] =
      prev === undefined || prev === q.price
        ? 'flat'
        : q.price > prev
          ? 'up'
          : 'down'
    prevRef.current[q.symbol] = q.price
  }

  return (
    <section
      id="panel-watchlist"
      className="panel panel-watchlist"
      aria-label="自选股"
    >
      <header className="panel-header">
        <md-icon aria-hidden="true">format_list_bulleted</md-icon>
        <h2 className="md-typescale-label-large">自选股 WL</h2>
        <span className="panel-header-hint md-typescale-label-small">
          {quotes.length} 只
        </span>
      </header>
      <div className="watchlist-scroll">
        <table className="data-table watchlist-table">
          <thead>
            <tr className="md-typescale-label-medium">
              <th scope="col">代码 / 名称</th>
              <th scope="col" className="num">最新价</th>
              <th scope="col" className="num">涨跌幅</th>
              <th scope="col" className="num">成交量</th>
            </tr>
          </thead>
          <tbody>
            {quotes.map((q) => {
              const change = q.price - q.prevClose
              const pct = (change / q.prevClose) * 100
              const up = change >= 0
              const dir = directions[q.symbol]
              return (
                <tr
                  key={q.symbol}
                  className={q.symbol === selected ? 'row-selected' : undefined}
                  onClick={() => onSelect(q.symbol)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelect(q.symbol)
                    }
                  }}
                  aria-selected={q.symbol === selected}
                >
                  <td>
                    <span className="cell-symbol md-typescale-label-large">
                      {q.symbol}
                    </span>
                    <span className="cell-name md-typescale-body-small">
                      {q.name}
                    </span>
                  </td>
                  <td className="num">
                    <span
                      key={`${q.symbol}-${q.price.toFixed(4)}`}
                      className={`cell-price md-typescale-body-medium ${
                        dir === 'up'
                          ? 'flash-up'
                          : dir === 'down'
                            ? 'flash-down'
                            : ''
                      }`}
                    >
                      {fmtPrice(q.price)}
                    </span>
                  </td>
                  <td
                    className={`num md-typescale-body-medium ${up ? 'value-up' : 'value-down'}`}
                  >
                    <span className="cell-change">{fmtChange(change)}</span>
                    <span className="cell-pct">{fmtPct(pct)}</span>
                  </td>
                  <td className="num md-typescale-body-small cell-volume">
                    {fmtVolume(q.volume)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

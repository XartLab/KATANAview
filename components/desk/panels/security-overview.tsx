'use client'

import { useKdSubscription, usePanelSymbol } from '@/lib/kd-feed/provider'
import { getMeta } from '@/lib/kd-feed/fixtures'
import { fmtChange, fmtPct, fmtPrice, fmtVolume } from '@/lib/market-data'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'

export function SecurityOverview({ params }: PanelComponentProps) {
  const symbol = usePanelSymbol(params.symbol as string | undefined)
  const q = useKdSubscription({ channel: 'quote', symbol })
  const meta = getMeta(symbol)
  const up = q ? q.change >= 0 : true

  const rows: [string, string][] = q
    ? [
        ['开盘', fmtPrice(q.open)],
        ['最高', fmtPrice(q.high)],
        ['最低', fmtPrice(q.low)],
        ['昨收', fmtPrice(q.prevClose)],
        ['买一', `${fmtPrice(q.bid)} × ${q.bidSize}`],
        ['卖一', `${fmtPrice(q.ask)} × ${q.askSize}`],
        ['成交量', fmtVolume(q.volume)],
        ['价差', fmtPrice(q.ask - q.bid)],
      ]
    : []

  return (
    <div className="dk-body dk-scroll security-overview">
      <div className="so-hero">
        <div className="so-name">
          <span className="sym-code lg">{symbol}</span>
          <span className="sym-name">{meta.name}</span>
        </div>
        <div className={`so-price mono ${up ? 'value-up' : 'value-down'}`}>
          <span className="so-last">{q ? fmtPrice(q.last) : '—'}</span>
          {q && (
            <span className="so-chg">
              {fmtChange(q.change)} · {fmtPct(q.changePct)}
            </span>
          )}
        </div>
        <span className="dk-chip">{meta.market}</span>
      </div>
      <dl className="so-grid">
        {rows.map(([k, v]) => (
          <div className="so-cell" key={k}>
            <dt>{k}</dt>
            <dd className="mono">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

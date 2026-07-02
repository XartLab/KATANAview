'use client'

import { useKdSubscription, usePanelSymbol } from '@/lib/kd-feed/provider'
import { getMeta } from '@/lib/kd-feed/fixtures'
import { fmtPct, fmtPrice } from '@/lib/market-data'
import type { Timeframe } from '@/lib/kd-feed/types'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'
import { ChartEngine } from '../chart-engine'

export function MiniChartPanel({ params }: PanelComponentProps) {
  const symbol = usePanelSymbol(params.symbol as string | undefined)
  const tf = ((params.timeframe as Timeframe) || '1D') as Timeframe
  const q = useKdSubscription({ channel: 'quote', symbol })
  const meta = getMeta(symbol)
  const up = q ? q.change >= 0 : true

  return (
    <div className="dk-body mini-chart">
      <div className="mini-chart-head">
        <div className="mini-chart-sym">
          <span className="sym-code">{symbol}</span>
          <span className="sym-name">{meta.name}</span>
        </div>
        <div className={`mini-chart-price mono ${up ? 'value-up' : 'value-down'}`}>
          {q ? fmtPrice(q.last) : '—'}
          <span className="mini-chart-pct">{q ? fmtPct(q.changePct) : ''}</span>
        </div>
      </div>
      <div className="mini-chart-canvas">
        <ChartEngine symbol={symbol} timeframe={tf} kind="area" compact />
      </div>
    </div>
  )
}

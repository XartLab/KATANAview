'use client'

// TTWorkbenchFrame —— 主图结构壳：标的抬头 + 时间框 + 图型切换 + 图表引擎。
import { useState } from 'react'
import { useKdSubscription, usePanelSymbol } from '@/lib/kd-feed/provider'
import { getMeta } from '@/lib/kd-feed/fixtures'
import { fmtChange, fmtPct, fmtPrice } from '@/lib/market-data'
import type { Timeframe } from '@/lib/kd-feed/types'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'
import { ChartEngine, type ChartKind } from '../chart-engine'

const TIMEFRAMES: Timeframe[] = ['1D', '5D', '1M', '1Y']

export function TTWorkbenchFrame({ params, setParams }: PanelComponentProps) {
  const symbol = usePanelSymbol(params.symbol as string | undefined)
  const [tf, setTf] = useState<Timeframe>(((params.timeframe as Timeframe) || '1D'))
  const [kind, setKind] = useState<ChartKind>('candles')
  const q = useKdSubscription({ channel: 'quote', symbol })
  const meta = getMeta(symbol)
  const up = q ? q.change >= 0 : true

  const chooseTf = (t: Timeframe) => {
    setTf(t)
    setParams({ timeframe: t })
  }

  return (
    <div className="dk-body workbench">
      <div className="workbench-head">
        <div className="workbench-title">
          <span className="sym-code lg">{symbol}</span>
          <span className="sym-name">{meta.name}</span>
          <span className="dk-chip">{meta.market}</span>
        </div>
        {q && (
          <div className={`workbench-quote mono ${up ? 'value-up' : 'value-down'}`}>
            <span className="workbench-last">{fmtPrice(q.last)}</span>
            <span>{fmtChange(q.change)}</span>
            <span>{fmtPct(q.changePct)}</span>
          </div>
        )}
      </div>

      <div className="workbench-toolbar">
        <div className="seg" role="tablist" aria-label="时间范围">
          {TIMEFRAMES.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={t === tf}
              className={`seg-btn ${t === tf ? 'is-on' : ''}`}
              onClick={() => chooseTf(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="图型">
          <button
            className={`seg-btn ${kind === 'candles' ? 'is-on' : ''}`}
            onClick={() => setKind('candles')}
            aria-label="K线图"
          >
            <md-icon>candlestick_chart</md-icon>
          </button>
          <button
            className={`seg-btn ${kind === 'area' ? 'is-on' : ''}`}
            onClick={() => setKind('area')}
            aria-label="面积图"
          >
            <md-icon>show_chart</md-icon>
          </button>
        </div>
        {q && (
          <div className="workbench-ohlc mono">
            <span>开 {fmtPrice(q.open)}</span>
            <span>高 {fmtPrice(q.high)}</span>
            <span>低 {fmtPrice(q.low)}</span>
          </div>
        )}
      </div>

      <div className="workbench-canvas">
        <ChartEngine symbol={symbol} timeframe={tf} kind={kind} />
      </div>
    </div>
  )
}

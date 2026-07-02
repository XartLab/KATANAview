'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  fmtChange,
  fmtPct,
  fmtPrice,
  fmtVolume,
  generateSeries,
  type Quote,
  type Timeframe,
} from '@/lib/market-data'

const TIMEFRAMES: Timeframe[] = ['1D', '5D', '1M', '1Y']

const X_LABELS: Record<Timeframe, string[]> = {
  '1D': ['09:30', '11:00', '12:30', '14:00', '15:30'],
  '5D': ['周一', '周二', '周三', '周四', '周五'],
  '1M': ['第1周', '第2周', '第3周', '第4周', '本周'],
  '1Y': ['1月', '4月', '7月', '10月', '现在'],
}

const VIEW_W = 800
const VIEW_H = 300

export function PriceChart({ quote }: { quote: Quote }) {
  const [tfIndex, setTfIndex] = useState(0)
  const timeframe = TIMEFRAMES[tfIndex]

  // 基础历史序列（确定性），加上实时跳动追加的点
  const baseSeries = useMemo(
    () => generateSeries(quote.symbol, timeframe, quote.prevClose),
    [quote.symbol, quote.prevClose, timeframe],
  )
  const [livePoints, setLivePoints] = useState<number[]>([])

  useEffect(() => {
    setLivePoints([])
  }, [quote.symbol, timeframe])

  useEffect(() => {
    setLivePoints((prev) => [...prev, quote.price].slice(-40))
  }, [quote.price])

  const series = useMemo(
    () => [...baseSeries, ...livePoints],
    [baseSeries, livePoints],
  )

  const { path, areaPath, min, max, lastY } = useMemo(() => {
    const lo = Math.min(...series)
    const hi = Math.max(...series)
    const pad = (hi - lo) * 0.08 || 1
    const yMin = lo - pad
    const yMax = hi + pad
    const toX = (i: number) => (i / (series.length - 1)) * VIEW_W
    const toY = (v: number) =>
      VIEW_H - ((v - yMin) / (yMax - yMin)) * VIEW_H
    let d = ''
    for (let i = 0; i < series.length; i++) {
      d += `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(2)},${toY(series[i]).toFixed(2)}`
    }
    const area = `${d}L${VIEW_W},${VIEW_H}L0,${VIEW_H}Z`
    return {
      path: d,
      areaPath: area,
      min: yMin,
      max: yMax,
      lastY: toY(series[series.length - 1]),
    }
  }, [series])

  const change = quote.price - quote.prevClose
  const pct = (change / quote.prevClose) * 100
  const up = change >= 0
  const trendClass = up ? 'value-up' : 'value-down'

  const yLabels = useMemo(() => {
    const steps = 4
    const out: string[] = []
    for (let i = 0; i <= steps; i++) {
      out.push(fmtPrice(max - ((max - min) / steps) * i))
    }
    return out
  }, [min, max])

  return (
    <section className="panel panel-chart" aria-label="价格图表">
      <header className="panel-header">
        <md-icon aria-hidden="true">candlestick_chart</md-icon>
        <h2 className="md-typescale-label-large">
          {quote.symbol} · {quote.name}
        </h2>
        <span className="panel-header-hint md-typescale-label-small">
          {quote.market}
        </span>
      </header>

      <div className="quote-strip">
        <div className="quote-price-block">
          <span className={`quote-last md-typescale-headline-medium ${trendClass}`}>
            {fmtPrice(quote.price)}
          </span>
          <span className={`md-typescale-body-medium ${trendClass}`}>
            {fmtChange(change)} ({fmtPct(pct)}) {up ? '▲' : '▼'}
          </span>
        </div>
        <dl className="quote-stats md-typescale-body-small">
          <div><dt>开盘</dt><dd>{fmtPrice(quote.open)}</dd></div>
          <div><dt>最高</dt><dd className="value-up">{fmtPrice(quote.high)}</dd></div>
          <div><dt>最低</dt><dd className="value-down">{fmtPrice(quote.low)}</dd></div>
          <div><dt>昨收</dt><dd>{fmtPrice(quote.prevClose)}</dd></div>
          <div><dt>成交量</dt><dd>{fmtVolume(quote.volume)}</dd></div>
        </dl>
      </div>

      <md-tabs
        class="chart-tabs"
        active-tab-index={tfIndex}
        aria-label="时间范围"
        onchange={(e: Event) =>
          setTfIndex(
            (e.target as HTMLElement & { activeTabIndex: number })
              .activeTabIndex,
          )
        }
      >
        {TIMEFRAMES.map((tf) => (
          <md-secondary-tab key={tf}>{tf}</md-secondary-tab>
        ))}
      </md-tabs>

      <div className="chart-area">
        <div className="chart-y-labels md-typescale-label-small" aria-hidden="true">
          {yLabels.map((label, i) => (
            <span key={i}>{label}</span>
          ))}
        </div>
        <div className="chart-svg-wrap">
          <svg
            className="chart-svg"
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`${quote.name} ${timeframe} 价格走势图`}
          >
            <defs>
              <linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={`var(--md-sys-color-${up ? 'tertiary' : 'error'})`}
                  stopOpacity="0.28"
                />
                <stop
                  offset="100%"
                  stopColor={`var(--md-sys-color-${up ? 'tertiary' : 'error'})`}
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            {[0.25, 0.5, 0.75].map((f) => (
              <line
                key={f}
                x1="0"
                x2={VIEW_W}
                y1={VIEW_H * f}
                y2={VIEW_H * f}
                className="chart-gridline"
              />
            ))}
            <path d={areaPath} fill="url(#chart-fill)" />
            <path
              d={path}
              fill="none"
              className={up ? 'chart-line-up' : 'chart-line-down'}
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1="0"
              x2={VIEW_W}
              y1={lastY}
              y2={lastY}
              className="chart-lastline"
            />
          </svg>
        </div>
        <div className="chart-x-labels md-typescale-label-small" aria-hidden="true">
          {X_LABELS[timeframe].map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
      </div>
    </section>
  )
}

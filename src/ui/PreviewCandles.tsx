// SPDX-License-Identifier: AGPL-3.0-only
import { candleShapes } from '@katana-ui/react/cn'
import { useRef, useState, type PointerEvent } from 'react'
import { useBoxWidth } from './use-box-width'

// 个股预览的日 K（#2985）：最近几十根蜡烛（涨跌按收盘对开盘，色走 --pnl-up-area / --pnl-down-area，跟涨跌配色一起换），MA5 / MA10 / MA20 三条均线，
// 底下四分之一是量柱；区间最高、最低价在那一根旁边标出来。悬停出竖线与读数（日期、开高低收、涨跌幅、量）。
// 蜡烛的几何用 KatanaUI 的 candleShapes（cn 套件，MiniKCardGrid 用的同一份）；但 KatanaUI 的小 K 线件（MiniK）没有导出、也没有均线、量柱与悬停，
// 所以整张图先放在应用适配层，应搬去 KatanaUI（见 #2985 的 PR「应搬到 KatanaUI 的件」）。

export type PreviewCandle = {
  readonly time: number
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume: number
}

export type PreviewCandlesProps = {
  candles: readonly PreviewCandle[]
  /** 整块高（像素）。 */
  height: number
  label: string
  format: {
    price: (value: number) => string
    percent: (value: number) => string
    volume: (value: number) => string
    date: (time: number) => string
  }
  names: { open: string; high: string; low: string; close: string; volume: string }
}

/** 均线的根数：A 股软件默认的 5、10、20 日（通达信、同花顺的日 K 默认都带这几条；2026-12-22 凭通用做法，待核对）。 */
const MA = [5, 10, 20] as const
const VOLUME_SHARE = 0.22
const GAP = 6
/** 均线读数一行的高（像素），在图上面，不压蜡烛。 */
const LEGEND_H = 16
/** 蜡烛区上下各留的空（像素）：区间最高、最低价的字放得下。 */
const BAND = 14

/** n 日均线：第 i 根是它与前 n−1 根收盘的平均；不够 n 根是 null（不拿短窗口凑）。 */
export function movingAverage(closes: readonly number[], n: number): (number | null)[] {
  let sum = 0
  return closes.map((close, index) => {
    sum += close
    if (index >= n) sum -= closes[index - n]
    return index >= n - 1 ? sum / n : null
  })
}

export function PreviewCandles({ candles, height, label, format, names }: PreviewCandlesProps) {
  const box = useRef<HTMLDivElement>(null)
  const width = useBoxWidth(box, 480)
  const [hover, setHover] = useState<number | null>(null)
  const plot = height - LEGEND_H
  const volumeH = Math.round(plot * VOLUME_SHARE)
  const priceH = plot - volumeH - GAP
  const laid = candleShapes(
    candles.map(({ open, high, low, close }) => ({ open, high, low, close })),
    width,
    priceH - BAND * 2,
    0.3,
  )
  if (!laid) return <div className="kc-pv-candles" ref={box} style={{ height }} />
  const [lo, hi] = laid.domain
  const y = (price: number) => BAND + (priceH - BAND * 2) - ((price - lo) / (hi - lo || 1)) * (priceH - BAND * 2)
  const slot = width / candles.length
  const closes = candles.map((candle) => candle.close)
  const lines = MA.map((n) => {
    const points = movingAverage(closes, n)
      .map((value, index) => (value === null ? null : `${(slot * (index + 0.5)).toFixed(1)},${y(value).toFixed(1)}`))
      .filter((point) => point !== null)
    return { n, points: points.join(' '), last: movingAverage(closes, n).at(-1) ?? null }
  })
  const maxVolume = Math.max(0, ...candles.map((candle) => candle.volume))
  let top = 0
  let bottom = 0
  candles.forEach((candle, index) => {
    if (candle.high > candles[top].high) top = index
    if (candle.low < candles[bottom].low) bottom = index
  })
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left
    setHover(Math.max(0, Math.min(candles.length - 1, Math.floor((event.clientX - left) / slot))))
  }
  const shown = hover === null ? null : candles[hover]
  const before = hover === null || hover === 0 ? null : candles[hover - 1]
  const change = shown && before && before.close > 0 ? (shown.close / before.close - 1) * 100 : null
  const mark = (index: number, price: number, side: 'top' | 'bottom') => {
    const cx = slot * (index + 0.5)
    const right = cx < width / 2
    return (
      <span
        className={`kc-pv-extreme is-${side}`}
        style={{
          top: LEGEND_H + (side === 'top' ? Math.max(0, y(price) - BAND) : Math.min(priceH - BAND, y(price) + 2)),
          ...(right ? { left: cx + 4 } : { right: width - cx + 4 }),
        }}
      >
        {format.price(price)}
      </span>
    )
  }
  return (
    <div className="kc-pv-candles" ref={box} style={{ height }}>
      <div className="kc-pv-legend" aria-hidden>
        {lines.map((line) => (
          <span key={line.n} className={`is-ma${line.n}`}>
            MA{line.n} {line.last === null ? '—' : format.price(line.last)}
          </span>
        ))}
      </div>
      <svg
        width={width}
        height={plot}
        role="img"
        aria-label={label}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <line className="kc-pv-grid" x1={0} x2={width} y1={0.5} y2={0.5} />
        <line className="kc-pv-grid" x1={0} x2={width} y1={priceH - 0.5} y2={priceH - 0.5} />
        <g transform={`translate(0 ${BAND})`}>
          {laid.shapes.map((shape, index) => (
            <g key={candles[index].time} className={`kc-pv-candle is-${shape.tone}`}>
              <line x1={shape.wickX} x2={shape.wickX} y1={shape.wickTop} y2={shape.wickBottom} />
              <rect x={shape.bodyX} y={shape.bodyTop} width={shape.bodyWidth} height={shape.bodyHeight} />
            </g>
          ))}
        </g>
        {lines.map((line) => (
          <polyline key={line.n} className={`kc-pv-ma is-ma${line.n}`} points={line.points} />
        ))}
        <g transform={`translate(0 ${priceH + GAP})`}>
          {maxVolume > 0 &&
            candles.map((candle, index) => {
              const h = Math.max(1, (candle.volume / maxVolume) * volumeH)
              const tone = laid.shapes[index].tone
              return (
                <rect
                  key={candle.time}
                  className={`kc-pv-vol is-${tone === 'flat' ? 'up' : tone}`}
                  x={laid.shapes[index].bodyX}
                  y={volumeH - h}
                  width={laid.shapes[index].bodyWidth}
                  height={h}
                />
              )
            })}
        </g>
        {hover !== null && (
          <line className="kc-pv-cross" x1={slot * (hover + 0.5)} x2={slot * (hover + 0.5)} y1={0} y2={plot} />
        )}
      </svg>
      {mark(top, candles[top].high, 'top')}
      {mark(bottom, candles[bottom].low, 'bottom')}
      {shown && (
        <div
          className="kc-pv-readout"
          style={slot * (hover! + 0.5) > width / 2 ? { left: 8 } : { right: 8 }}
          data-testid="pv-daily-readout"
        >
          <span className="kc-pv-readout-time">{format.date(shown.time)}</span>
          <span>
            {names.open}
            <b>{format.price(shown.open)}</b>
          </span>
          <span>
            {names.high}
            <b>{format.price(shown.high)}</b>
          </span>
          <span>
            {names.low}
            <b>{format.price(shown.low)}</b>
          </span>
          <span>
            {names.close}
            <b className={change === null || change === 0 ? undefined : change > 0 ? 'is-up' : 'is-down'}>
              {format.price(shown.close)} {change === null ? '' : format.percent(change)}
            </b>
          </span>
          <span>
            {names.volume}
            <b>{format.volume(shown.volume)}</b>
          </span>
        </div>
      )}
    </div>
  )
}

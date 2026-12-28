// SPDX-License-Identifier: AGPL-3.0-only
import { cnDay } from '@katanaview/market/cn-minichart'
import type { Bar } from '@katanaview/market/datafeed'
import { t } from '@lingui/core/macro'
import { memo, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { DataSource } from '../../connections/sources/source-types'
import { formatChange, formatPrice } from '../kit/symbol/watchlist-model'
import { staleNote, useMiniEntry, type MiniGate } from './mini-entry'
import { candleShape } from './minichart-shape'
import { MiniDash } from './MiniDash'
import { changePart, hoverAt, MiniReadout, type Hover, type Part } from './MiniReadout'
import { useBoxSize, useInWindow, useSettled } from './view-window'

// 自选「图」一组的日 K 小图（#2978，TSP W06）：最近 20 或 60 根日 K，涨跌色同分时一套 token；最后一根没收时跟着最新价改；悬停出开高低收与涨跌。
// 只在行进了看得见的窗口时挂图、取数（view-window.ts）；格子跟着行情每秒重渲染，memo 只认原始值。

export type DailyProps = {
  symbol: string
  source: DataSource | null
  count: number
  precision: number | null
  /** 最新价：最后一根还没收的日 K 跟着它改。 */
  last: number | null
  /** 行情里今天的官方昨收：最后一根是今天时用它算涨跌、定一字板的方向。 */
  prevClose: number | null
}

const DAY = 86_400_000

/** 最后一根日 K 还没收（开盘时间起不到一天）就用最新价改它的收、高、低，盘中格子跟着行情走，不用每秒重取。last 是 null 时不改。 */
function withLive(bars: readonly Bar[], last: number | null): readonly Bar[] {
  const tail = bars[bars.length - 1]
  if (!tail || last === null || tail.close === last) return bars
  return [
    ...bars.slice(0, -1),
    { ...tail, close: last, high: Math.max(tail.high, last), low: Math.min(tail.low, last) },
  ]
}

export const MiniDaily = memo(function MiniDaily({ view, index, ...props }: DailyProps & MiniGate) {
  return useInWindow(view, index) ? <DailyChart {...props} /> : <div className="kc-mini" data-mini="daily" />
})

function DailyChart({ symbol, source, count, precision, last, prevClose }: DailyProps) {
  const ref = useRef<HTMLDivElement>(null)
  const box = useBoxSize(ref)
  const settled = useSettled()
  const entry = useMiniEntry('day', source, symbol, settled)
  const [hover, setHover] = useState<Hover | null>(null)
  // 最后一根没收时才跟最新价（只认是不是，不认时刻：时钟每秒在走，坐标不该每秒重算）。
  const tail = entry.bars?.[entry.bars.length - 1]
  const now = source ? source.now() : 0
  const live =
    tail !== undefined && last !== null && last > 0 && now >= tail.time && now < tail.time + DAY ? last : null
  const bars = useMemo(() => (entry.bars ? withLive(entry.bars, live) : null), [entry.bars, live])
  const official = tail && source && cnDay(tail.time) === cnDay(now) ? prevClose : null
  const shape = useMemo(
    () => (bars && box.width > 0 ? candleShape(bars, count, box.width, box.height, official) : null),
    [bars, count, box.width, box.height, official],
  )
  let why: string | null = null
  if (!source) why = t({ message: '没连数据源：在「连接」里连一个能给这只品种行情的源', context: 'tooltip' })
  else if (entry.bars === null)
    why = entry.error ? t({ message: `取不到日 K：${entry.error}`, context: 'tooltip' }) : null
  else if (entry.bars.length === 0) why = t({ message: '数据源没给这只品种的日 K', context: 'tooltip' })

  const lastDay = tail ? new Date(tail.time).toISOString().slice(0, 10) : ''
  const stale = entry.error && tail ? staleNote(entry.error, lastDay) : null

  const digits = precision ?? 2
  const readout = (): Part[] => {
    const candle = hover && shape ? shape.candles[hover.index] : undefined
    if (!candle) return []
    const { bar, change } = candle
    return [
      { text: new Date(bar.time).toISOString().slice(0, 10) },
      {
        text: t`开 ${formatPrice(bar.open, digits)} 高 ${formatPrice(bar.high, digits)} 低 ${formatPrice(bar.low, digits)} 收 ${formatPrice(bar.close, digits)}`,
      },
      ...(change === null ? [] : [changePart(change)]),
    ]
  }
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!shape || event.pointerType === 'touch') return
    const rect = event.currentTarget.getBoundingClientRect()
    const local = event.clientX - rect.left
    const index = Math.min(shape.candles.length - 1, Math.max(0, Math.floor((local - shape.offset) / shape.slot)))
    setHover(hoverAt(event, index))
  }
  const lastCandle = shape?.candles[shape.candles.length - 1]
  const candleCount = shape?.candles.length ?? 0
  return (
    <div
      ref={ref}
      className="kc-mini"
      data-mini="daily"
      data-state={shape && why === null ? 'drawn' : why ? 'dash' : 'empty'}
      data-stale={stale ? true : undefined}
      aria-busy={entry.loading || undefined}
    >
      {why ? (
        <MiniDash why={why} />
      ) : shape ? (
        <svg
          width={box.width}
          height={box.height}
          className="kc-mini-svg"
          role="img"
          aria-label={[
            lastCandle?.change === null || !lastCandle
              ? t`近 ${candleCount} 根日 K`
              : t`近 ${candleCount} 根日 K：${formatChange(lastCandle.change)}`,
            ...(stale ? [stale] : []),
          ].join(' · ')}
          shapeRendering="crispEdges"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {stale && <title>{stale}</title>}
          {shape.rects.map((rect, i) => (
            <g key={shape.candles[i].bar.time} className={`kc-mini-candle is-${rect.tone}`}>
              <line x1={rect.x} x2={rect.x} y1={rect.high} y2={rect.low} />
              <rect x={rect.left} y={rect.top} width={rect.bodyWidth} height={rect.bodyHeight} />
            </g>
          ))}
          {hover && shape.rects[hover.index] && (
            <line
              className="kc-mini-cross"
              x1={shape.rects[hover.index].x}
              x2={shape.rects[hover.index].x}
              y1={0}
              y2={box.height}
            />
          )}
        </svg>
      ) : null}
      {hover && shape && <MiniReadout at={hover} parts={readout()} />}
    </div>
  )
}

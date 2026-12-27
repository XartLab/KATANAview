// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { valueTicks } from '../kit/table/EquityCurve'
import '../../styles/equity-curve.css'
import '../../styles/backtest-trial.css'

// 止损止盈页的累计盈亏、蒙特卡洛页的累计分布共用的折线图：横轴是数值（第几笔、百分比），悬停读数，点一点交给外面。
// 画法跟 CompareCurves 一样（现有的手画 SVG 折线），颜色用同一套 kc-bt-line。

export type PlotLine = { id: string; name: string; className: string; points: readonly { x: number; y: number }[] }

const HEIGHT = 170
const [TOP, LEFT, RIGHT, BOTTOM] = [8, 56, 12, 22]

export function TrialPlot({
  lines,
  label,
  xText,
  yText,
  reading,
  onPick,
  baseline = 0,
}: {
  lines: readonly PlotLine[]
  label: string
  xText: (x: number) => string
  yText: (y: number) => string
  /** 悬停在第一条线的第 index 个点上时写什么。 */
  reading: (index: number) => string
  onPick?: (index: number) => void
  /** 画一条虚线的纵坐标（盈亏的 0），null 不画。 */
  baseline?: number | null
}) {
  const host = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(480)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    if (!host.current) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(Math.floor(entry.contentRect.width))
    })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  const first = lines[0]?.points ?? []
  if (first.length === 0) return null
  const ys = lines.flatMap((line) => line.points.map((point) => point.y)).concat(baseline === null ? [] : [baseline])
  const [least, most] = [Math.min(...ys), Math.max(...ys)]
  const pad = (most - least) * 0.08 || 1
  const [low, high] = [least - pad, most + pad]
  const [start, end] = [first[0]!.x, first.at(-1)!.x]
  const plot = Math.max(40, width - LEFT - RIGHT)
  const floor = HEIGHT - BOTTOM
  const x = (value: number) => LEFT + (end === start ? 0.5 : (value - start) / (end - start)) * plot
  const y = (value: number) => TOP + (1 - (value - low) / (high - low)) * (floor - TOP)
  const at = (clientX: number, box: DOMRect) => {
    const place = Math.min(1, Math.max(0, (clientX - box.left - LEFT) / plot))
    return Math.min(first.length - 1, Math.max(0, Math.round(place * (first.length - 1))))
  }
  const xTicks = Array.from(new Set([0, 0.25, 0.5, 0.75, 1].map((p) => start + p * (end - start))))
  return (
    <div className="kc-eq">
      <div className="kc-eq-legend">
        {lines.map((line) => (
          <span key={line.id} data-line={line.id}>
            <i className={`kc-eq-key-line ${line.className}`} />
            {line.name}
          </span>
        ))}
      </div>
      <svg
        ref={host}
        className="kc-trial-plot"
        width="100%"
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="img"
        aria-label={label}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(event) => setHover(at(event.clientX, event.currentTarget.getBoundingClientRect()))}
        onClick={(event) => onPick?.(at(event.clientX, event.currentTarget.getBoundingClientRect()))}
      >
        <g className="kc-eq-grid">
          {valueTicks(low, high).map((tick) => (
            <line key={tick} x1={LEFT} x2={LEFT + plot} y1={y(tick)} y2={y(tick)} />
          ))}
        </g>
        <g className="kc-eq-axis">
          {valueTicks(low, high).map((tick) => (
            <text key={tick} x={LEFT - 6} y={y(tick) + 3} textAnchor="end">
              {yText(tick)}
            </text>
          ))}
          {xTicks.map((tick) => (
            <text key={tick} x={x(tick)} y={HEIGHT - 6} textAnchor="middle">
              {xText(tick)}
            </text>
          ))}
        </g>
        {baseline !== null && low < baseline && baseline < high && (
          <line className="kc-trial-zero" x1={LEFT} x2={LEFT + plot} y1={y(baseline)} y2={y(baseline)} />
        )}
        {lines.map((line) => (
          <path
            key={line.id}
            className={`kc-eq-ref ${line.className}`}
            data-line={line.id}
            d={line.points.map((point, index) => `${index ? 'L' : 'M'}${x(point.x)} ${y(point.y)}`).join(' ')}
          />
        ))}
        {hover !== null && (
          <>
            <line className="kc-eq-cross" x1={x(first[hover]!.x)} x2={x(first[hover]!.x)} y1={TOP} y2={floor} />
            {lines.map((line) => {
              const point = line.points[hover]
              return point && <circle key={line.id} className="kc-trial-dot" cx={x(point.x)} cy={y(point.y)} r={3} />
            })}
          </>
        )}
      </svg>
      <p className="kc-trial-read" aria-live="polite" data-plot-read={label}>
        {hover === null ? '\u00a0' : reading(hover)}
      </p>
    </div>
  )
}

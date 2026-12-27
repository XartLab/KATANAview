// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { timeTicks, timeX, valueTicks } from '../kit/table/EquityCurve'
import { percent } from '../kit/number-text'
import type { CurvePoint } from './proof-model'
import '../../styles/equity-curve.css'

// 几份回测的净值叠在一起：纵轴是离本金多少，本金不同也能比；横轴是时间，不在同一段的各画各的位置。

export type CompareLine = { id: string; name: string; points: readonly CurvePoint[] }

const HEIGHT = 150
const TOP = 8
const LEFT = 52
const RIGHT = 12
const BOTTOM = 22

/** time 之前最近的一点；不在这份的区间里是 null。 */
export function valueAtTime(points: readonly CurvePoint[], time: number): number | null {
  if (points.length === 0 || time < points[0]!.time || time > points.at(-1)!.time) return null
  let [low, high] = [0, points.length - 1]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (points[middle]!.time <= time) low = middle
    else high = middle - 1
  }
  return points[low]!.value
}

export function CompareCurves({ lines, label }: { lines: readonly CompareLine[]; label: string }) {
  const zone = useDisplayZone()
  const host = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(560)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    if (!host.current) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(Math.floor(entry.contentRect.width))
    })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  let start = Infinity,
    end = -Infinity,
    least = 0,
    most = 0
  for (const { points } of lines) {
    for (const { time, value } of points) {
      start = Math.min(start, time)
      end = Math.max(end, time)
      least = Math.min(least, value)
      most = Math.max(most, value)
    }
  }
  if (start > end) return null
  const pad = (most - least) * 0.08 || 0.01
  const [low, high] = [least - pad, most + pad]
  const plot = Math.max(40, width - LEFT - RIGHT)
  const floor = HEIGHT - BOTTOM
  const x = (time: number) => timeX(time, start, end, LEFT, plot)
  const y = (value: number) => TOP + (1 - (value - low) / (high - low)) * (floor - TOP)
  return (
    <div className="kc-eq kc-bt-curves">
      <div className="kc-eq-legend">
        {lines.map((line, at) => {
          const value = hover === null ? line.points.at(-1)!.value : valueAtTime(line.points, hover)
          return (
            <span key={line.id} data-line={line.id}>
              <i className={`kc-eq-key-line kc-bt-line-${(at % 3) + 1}`} />
              {line.name} <b>{percent(value)}</b>
            </span>
          )
        })}
        {hover !== null && <span>{formatDateTime(hover, zone)}</span>}
      </div>
      <svg
        ref={host}
        width="100%"
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="img"
        aria-label={label}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const place = Math.min(1, Math.max(0, (event.clientX - box.left - LEFT) / plot))
          setHover(start + place * (end - start))
        }}
      >
        <g className="kc-eq-grid">
          {valueTicks(low, high).map((tick) => (
            <line key={tick} x1={LEFT} x2={LEFT + plot} y1={y(tick)} y2={y(tick)} />
          ))}
        </g>
        <g className="kc-eq-axis">
          {valueTicks(low, high).map((tick) => (
            <text key={tick} x={LEFT - 6} y={y(tick) + 3} textAnchor="end">
              {percent(tick)}
            </text>
          ))}
          {timeTicks(start, end, plot, zone).map((tick) => (
            <text key={tick.time} x={x(tick.time)} y={HEIGHT - 6} textAnchor="middle">
              {tick.label}
            </text>
          ))}
        </g>
        {lines.map((line, at) => (
          <path
            key={line.id}
            className={`kc-eq-ref kc-bt-line-${(at % 3) + 1}`}
            strokeDasharray={at >= 3 ? `${2 + Math.floor(at / 3) * 2} 3` : undefined}
            data-line={line.id}
            d={line.points.map((point, index) => `${index ? 'L' : 'M'}${x(point.time)} ${y(point.value)}`).join(' ')}
          />
        ))}
        {hover !== null && <line className="kc-eq-cross" x1={x(hover)} x2={x(hover)} y1={TOP} y2={floor} />}
      </svg>
    </div>
  )
}

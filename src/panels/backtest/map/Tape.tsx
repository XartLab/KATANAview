// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, type PointerEvent } from 'react'
import type { Axis } from '../../../analysis/pine/knob-axis'
import type { Cells } from '../terrain-model'

const GAP = 24
const TALL = 30

/** 一根带子：刻度是参数值，柱子是另一个参数不动时每个值赚亏多少。拖带子就是换这个参数。 */
export function Tape({
  axis,
  at,
  cells,
  reach,
  side,
  onAt,
  onHold,
}: {
  axis: Axis
  at: number
  cells: Cells
  /** 多少钱画到满高。 */
  reach: number
  side: 'top' | 'right'
  onAt: (index: number) => void
  onHold: (holding: boolean) => void
}) {
  const from = useRef<{ place: number; at: number } | null>(null)
  const flat = side === 'top'
  const place = (event: PointerEvent) => (flat ? event.clientX : event.clientY)
  const drop = () => {
    from.current = null
    onHold(false)
  }
  return (
    <div
      className="kc-tape"
      data-side={side}
      role="slider"
      tabIndex={0}
      aria-label={axis.knob.name}
      aria-valuemin={axis.values[0]}
      aria-valuemax={axis.values.at(-1)}
      aria-valuenow={axis.values[at]}
      aria-orientation={flat ? 'horizontal' : 'vertical'}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        from.current = { place: place(event), at }
        onHold(true)
      }}
      onPointerMove={(event) => {
        if (!from.current) return
        const moved = ((place(event) - from.current.place) / GAP) * (flat ? -1 : 1)
        const next = Math.round(from.current.at + moved)
        const index = Math.min(axis.values.length - 1, Math.max(0, next))
        if (index !== at) onAt(index)
      }}
      onPointerUp={drop}
      onPointerCancel={drop}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key]
        if (!step) return
        event.preventDefault()
        event.stopPropagation()
        onAt(Math.min(axis.values.length - 1, Math.max(0, at + step)))
      }}
    >
      <ol style={{ transform: flat ? `translateX(${-at * GAP}px)` : `translateY(${at * GAP}px)` }}>
        {axis.values.map((value, index) => {
          const net = cells[index]?.trades ? cells[index]!.net : null
          const size = net === null ? 0 : Math.max(1, Math.min(1, Math.abs(net) / reach) * TALL)
          return (
            <li key={value} data-now={index === at || undefined} data-long={index % 5 === at % 5 || undefined}>
              <i
                data-pnl={net === null ? undefined : net > 0 ? 'up' : 'down'}
                style={{ ['--size' as string]: `${size}px` }}
              />
              <span>{value}</span>
            </li>
          )
        })}
      </ol>
      <b aria-hidden="true" />
    </div>
  )
}

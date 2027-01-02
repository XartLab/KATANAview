// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { plotOf, yOf, type Box } from './trade-field-draw'
import { snapRule, valueAt, type Scale } from './trade-field-model'

/** 一条能拖的止损线或止盈线。关着时停在图的边上，拖进来就生效，拖回边上或双击关掉。 */
export function TradeFieldRule({
  kind,
  value,
  box,
  scale,
  onValue,
}: {
  kind: 'stop' | 'target'
  value: number
  box: Box
  scale: Scale
  onValue: (value: number) => void
}) {
  const { t } = useLingui()
  const grab = useRef<number | null>(null)
  const plot = plotOf(box)
  const sign = kind === 'stop' ? -1 : 1
  const edge = kind === 'stop' ? scale.down : scale.up
  const y = value > 0 ? yOf(box, scale, sign * value) : kind === 'stop' ? plot.bottom : plot.top
  const name = kind === 'stop' ? t`止损` : t`止盈`
  const text = value > 0 ? `${name} ${value.toFixed(2)}%` : name
  const move = (event: PointerEvent<HTMLElement>) => {
    if (grab.current === null) return
    event.stopPropagation()
    const top = event.currentTarget.parentElement!.getBoundingClientRect().top
    const place = (event.clientY - top - grab.current - plot.top) / (plot.bottom - plot.top)
    onValue(snapRule(sign * valueAt(scale, place), edge))
  }
  const keys = (event: KeyboardEvent) => {
    const step = (event.shiftKey ? 0.1 : 0.01) * (kind === 'stop' ? 1 : -1)
    const from = value > 0 ? value : edge * 0.9
    if (event.key === 'ArrowUp') onValue(snapRule(from - step, edge))
    else if (event.key === 'ArrowDown') onValue(snapRule(from + step, edge))
    else if (event.key === 'Delete' || event.key === 'Backspace') onValue(0)
    else return
    event.preventDefault()
  }
  return (
    <div
      className="kc-recap-rule"
      role="slider"
      tabIndex={0}
      data-rule={kind}
      data-on={value > 0 || undefined}
      aria-label={name}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={Number(edge.toFixed(2))}
      aria-valuenow={value}
      aria-valuetext={value > 0 ? text : t`关`}
      title={value > 0 ? t`双击关掉` : t`拖进图里试一试`}
      style={{ transform: `translateY(${y}px)` }}
      onKeyDown={keys}
      onDoubleClick={() => onValue(0)}
      onPointerDown={(event) => {
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        grab.current = event.clientY - event.currentTarget.parentElement!.getBoundingClientRect().top - y
      }}
      onPointerMove={move}
      onPointerUp={(event) => {
        event.stopPropagation()
        grab.current = null
      }}
      onPointerCancel={() => (grab.current = null)}
    >
      <i />
      <span>
        {text}
        {value === 0 &&
          (kind === 'stop' ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />)}
      </span>
    </div>
  )
}

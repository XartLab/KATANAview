// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { clockOfPull, DAY } from './day-tape'
import '../../styles/day-tape.css'

// 当天带子上面的时间刻度：按住拖、方向键（Shift 一次 10 分钟）、Home、End 往回看，双击或 Esc 回到现在。at 是 null 就是看现在。

const TICKS: readonly (readonly [number, string])[] = [
  [0, '09:30'],
  [60, '10:30'],
  [120, '11:30/13:00'],
  [180, '14:00'],
  [DAY, '15:00'],
]

export type DayScrubProps = {
  label: string
  /** 数据到哪一分钟：只能拖到这里。 */
  end: number
  at: number | null
  onAt: (at: number | null) => void
}

export function DayScrub({ label, end, at, onAt }: DayScrubProps) {
  const { t } = useLingui()
  const dragging = useRef(false)
  const here = at ?? end
  const go = (m: number) => onAt(m >= end ? null : Math.max(0, m))
  const pull = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    go(Math.round(((event.clientX - box.left) / Math.max(1, box.width)) * DAY))
  }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1
    const next =
      event.key === 'ArrowLeft' || event.key === 'ArrowDown'
        ? here - step
        : event.key === 'ArrowRight' || event.key === 'ArrowUp'
          ? here + step
          : event.key === 'Home'
            ? 0
            : event.key === 'End' || event.key === 'Escape'
              ? end
              : null
    if (next === null) return
    event.preventDefault()
    go(next)
  }
  return (
    <>
      <span className="kc-dt-axis-side">
        {at === null ? (
          <span className="kc-dt-hint">{t`拖动回看`}</span>
        ) : (
          <Button variant="ghost" size="sm" className="kc-dt-now" onClick={() => onAt(null)}>
            {t`回到现在`}
          </Button>
        )}
      </span>
      <div
        className="kc-dt-time"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={here}
        aria-valuetext={at === null ? t`现在` : clockOfPull(at)}
        onKeyDown={onKey}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragging.current = true
          event.currentTarget.setPointerCapture?.(event.pointerId)
          pull(event)
        }}
        onPointerMove={(event) => {
          if (dragging.current) pull(event)
        }}
        onPointerUp={() => {
          dragging.current = false
        }}
        onPointerCancel={() => {
          dragging.current = false
        }}
        onDoubleClick={() => onAt(null)}
      >
        {TICKS.map(([m, text]) => (
          <span
            key={m}
            className="kc-dt-tick"
            data-edge={m === 0 ? 'start' : m === DAY ? 'end' : undefined}
            style={{ left: `${(m / DAY) * 100}%` }}
          >
            {text}
          </span>
        ))}
        <i className="kc-dt-rest" style={{ left: `${(end / DAY) * 100}%` }} />
        <b
          className="kc-dt-knob"
          data-back={at !== null || undefined}
          data-edge={here > 210 ? 'end' : here < 30 ? 'start' : undefined}
          style={{ left: `${(here / DAY) * 100}%` }}
        >
          {at !== null && <span>{clockOfPull(at)}</span>}
        </b>
      </div>
    </>
  )
}

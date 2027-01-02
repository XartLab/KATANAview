// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { scheduleAnimationFrame } from '../../../time/ui-clock'
import {
  draw,
  limitAt,
  limitY,
  startLive,
  stepLive,
  type Box,
  type Live,
  type Palette,
  type Scene,
} from './prospect-draw'
import { HORIZON_DAYS, pastDays, type Futures, type Outlook, type Past } from './prospect-model'
import './prospect.css'

const DAY_MS = 86_400_000
const DAY_OFFSET_MS = 8 * 3_600_000

function paletteOf(element: Element): Palette {
  const style = getComputedStyle(element)
  const css = (name: string) => style.getPropertyValue(name).trim()
  return {
    down: css('--pnl-down'),
    mark: css('--signal-amber'),
    ink: css('--ink-100'),
    muted: css('--ink-300'),
    line: css('--line-200'),
    font: `${style.fontSize} ${style.fontFamily}`,
  }
}

/** 回测走到现在，往右是许多种未来。给了 onLimit，下面那条亏损上限就能拖。 */
export function Prospect({
  past,
  futures,
  outlook,
  quantity,
  limit,
  onLimit,
}: {
  past: Past
  futures: Futures | null
  outlook: Outlook | null
  quantity: number
  limit: number
  onLimit?: (value: number) => void
}) {
  const { t } = useLingui()
  const canvas = useRef<HTMLCanvasElement>(null)
  const handle = useRef<HTMLDivElement>(null)
  const live = useRef<Live | null>(null)
  const cancel = useRef<(() => void) | null>(null)
  const [box, setBox] = useState<Box>({ width: 0, height: 0 })
  const [held, setHeld] = useState(false)
  const days = useMemo(
    () => pastDays(past).map(({ day, low }) => ({ time: (day + 0.5) * DAY_MS - DAY_OFFSET_MS, low })),
    [past],
  )
  const now = t`现在`
  const end = t`${HORIZON_DAYS} 天后`
  const scene = useMemo<Scene>(
    () => ({ past, days, futures, outlook, quantity, limit, held, words: { now, end } }),
    [past, days, futures, outlook, quantity, limit, held, now, end],
  )
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element
      const ratio = element.ownerDocument.defaultView?.devicePixelRatio ?? 1
      element.width = Math.round(width * ratio)
      element.height = Math.round(height * ratio)
      setBox({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const element = canvas.current
    const ctx = element?.getContext('2d')
    if (!element || !ctx || !box.width) return
    if (live.current?.stop.length !== (outlook?.stopped.length ?? 0)) live.current = startLive(scene)
    const state = live.current
    const palette = paletteOf(element)
    let last = 0
    const tick = (time: number) => {
      const moving = stepLive(state, scene, last ? Math.min(64, time - last) : 16)
      last = time
      const ratio = element.width / box.width
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      draw(ctx, box, state, scene, palette)
      if (handle.current) handle.current.style.top = `${limitY(box, state)}px`
      cancel.current = moving ? scheduleAnimationFrame(tick) : null
    }
    cancel.current = scheduleAnimationFrame(tick)
    return () => cancel.current?.()
  }, [scene, box, outlook])
  const set = (value: number) => onLimit?.(Number(Math.max(value, 0).toPrecision(2)))
  return (
    <div className="kc-prospect">
      <canvas ref={canvas} aria-hidden="true" />
      {onLimit && (
        <div
          ref={handle}
          className="kc-prospect-limit"
          role="slider"
          tabIndex={0}
          aria-label={t`单日最多亏多少`}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuenow={limit}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            setHeld(true)
          }}
          onPointerMove={(event) => {
            const top = canvas.current?.getBoundingClientRect().top
            if (!held || !live.current || top === undefined) return
            const value = limitAt(box, live.current, event.clientY - top)
            if (value > 0) set(value)
          }}
          onLostPointerCapture={() => setHeld(false)}
          onKeyDown={(event) => {
            const step = event.key === 'ArrowDown' ? 1.05 : event.key === 'ArrowUp' ? 1 / 1.05 : null
            if (step === null) return
            event.preventDefault()
            const next = Number((limit * step).toPrecision(2))
            const nudge = 10 ** (Math.floor(Math.log10(limit)) - 1)
            set(next === limit ? limit + (step > 1 ? nudge : -nudge) : next)
          }}
        >
          <span>{`−${limit}`}</span>
        </div>
      )}
    </div>
  )
}

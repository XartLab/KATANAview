// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { scheduleAnimationFrame } from '../../time/ui-clock'
import { drawField, startLive, stepLive, type Box, type Live, type Palette, type Target } from './trade-field-draw'

const ENTER_MS = 1100
const REPLAY_MS = 9000

function readPalette(element: Element): Palette {
  const style = getComputedStyle(element)
  const css = (name: string) => style.getPropertyValue(name).trim()
  return {
    up: css('--pnl-up'),
    down: css('--pnl-down'),
    fee: css('--signal-amber'),
    ink: css('--ink-100'),
    muted: css('--ink-300'),
    line: css('--line-200'),
    font: `${style.fontSize} ${style.fontFamily}`,
  }
}

/** 画布的尺寸、动画和重放。onStep 每帧给当前走到第几笔和那时的累计盈亏。 */
export function useTradeStage(
  canvas: RefObject<HTMLCanvasElement | null>,
  target: Target,
  hover: number | null,
  feeText: string,
  feeTotal: string,
  rules: readonly number[],
  onStep: (rank: number, total: number, replaying: boolean) => void,
) {
  const [box, setBox] = useState<Box>({ width: 0, height: 0 })
  const [replaying, setReplaying] = useState(false)
  const live = useRef<Live | null>(null)
  const clock = useRef({ reveal: 0, length: ENTER_MS, last: 0, replay: false })
  const cancel = useRef<(() => void) | null>(null)
  const latest = useRef({ target, hover, box, feeText, feeTotal, rules, onStep })

  const kick = useCallback(() => {
    if (cancel.current) return
    clock.current.last = 0
    const tick = (now: number) => {
      cancel.current = null
      const element = canvas.current
      const ctx = element?.getContext('2d')
      const { target, hover, box, feeText, feeTotal, rules, onStep } = latest.current
      if (!element || !ctx || !box.width) return
      const time = clock.current
      // 按真实经过的时间走：帧慢的机器上数字也照样准时到位，不会停在半路。
      const dt = time.last ? now - time.last : 16
      time.last = now
      time.reveal = Math.min(1, time.reveal + dt / time.length)
      if (live.current?.rank.length !== target.rank.length) live.current = startLive(target, live.current)
      const moving = stepLive(live.current, target, time.reveal, dt)
      const scale = element.width / box.width
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      drawField(ctx, {
        box,
        live: live.current,
        target,
        palette: readPalette(element),
        reveal: time.reveal,
        hover,
        feeText,
        feeTotal,
        rules,
      })
      const count = target.rank.length
      const rank = Math.min(count - 1, Math.max(0, Math.ceil(time.reveal * count) - 1))
      onStep(rank, live.current.curve[rank] ?? 0, time.replay && time.reveal < 1)
      if (time.replay && time.reveal >= 1) {
        time.replay = false
        setReplaying(false)
      }
      if (moving) cancel.current = scheduleAnimationFrame(tick)
    }
    cancel.current = scheduleAnimationFrame(tick)
  }, [canvas])

  useLayoutEffect(() => {
    latest.current = { target, hover, box, feeText, feeTotal, rules, onStep }
    kick()
  }, [target, hover, box, feeText, feeTotal, rules, onStep, kick])

  // 一笔都没有时画布不在页面上，有了再接上。
  const shown = target.rank.length > 0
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
    return () => {
      observer.disconnect()
      cancel.current?.()
      cancel.current = null
    }
  }, [canvas, shown])

  const replay = useCallback(() => {
    const time = clock.current
    // 放到一半再点是直接看结果。
    if (time.replay) time.reveal = 1
    else {
      time.reveal = 0
      time.length = REPLAY_MS
      time.replay = true
      setReplaying(true)
    }
    kick()
  }, [kick])

  return { box, replay, replaying }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
import { candleDots, fly, koiDots } from './intro-flight'

const KoiPond = lazy(() => import('../../ui/koi-pond/KoiPond').then((m) => ({ default: m.KoiPond })))

/** 自己往下走之前停多久。 */
const HOLD_MS = 1600
/** 真 K 线等多久还没有就不等了。 */
const CHART_WAIT_MS = 1500
const FADE_MS = 200

/** 开场：像素锦鲤与字标；按键、点击或到点后飞成右边图表的 K 线。 */
export function Intro({ onDone }: { onDone: () => void }) {
  const root = useRef<HTMLDivElement | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  // 飞行中途换阶段不能停它，只有整个开场卸载才停。
  const flight = useRef<() => void>(undefined)
  useEffect(() => () => flight.current?.(), [])
  const [phase, setPhase] = useState<'hold' | 'wait' | 'fly' | 'fade'>('hold')
  const go = () => setPhase((now) => (now === 'hold' ? 'wait' : now))
  const key = useEffectEvent((event: KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    go()
  })
  const finish = useEffectEvent(onDone)

  useEffect(() => {
    const timer = setTimeout(go, HOLD_MS)
    window.addEventListener('keydown', key, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', key, true)
    }
  }, [])

  useEffect(() => {
    if (phase === 'fade') {
      const timer = setTimeout(finish, FADE_MS)
      return () => clearTimeout(timer)
    }
    if (phase !== 'wait') return
    const deadline = performance.now() + CHART_WAIT_MS
    let cancel = () => {}
    const attempt = () => {
      const chart = document.querySelector<HTMLCanvasElement>('.kc-app .kv-chart canvas')
      const pond = root.current?.querySelector<HTMLCanvasElement>('.kc-onb-pond canvas, canvas.kc-onb-pond')
      const to = chart ? candleDots(chart) : []
      if (to.length && pond && canvas.current) {
        const from = koiDots(pond)
        setPhase('fly')
        flight.current = fly(canvas.current, from, to, () => setPhase('fade'))
      } else if (performance.now() > deadline) setPhase('fade')
      else {
        const timer = setTimeout(attempt, 100)
        cancel = () => clearTimeout(timer)
      }
    }
    attempt()
    return () => cancel()
  }, [phase])

  return (
    <div className="kc-onb-intro" data-phase={phase}>
      <div ref={root} className="kc-onb-intro-hit" onPointerDown={go}>
        <Suspense fallback={null}>
          <KoiPond className="kc-onb-pond" mood="connected" anchor=".kc-onb-mark" />
        </Suspense>
        <span className="kc-gate-mark kc-onb-mark">KATANA</span>
      </div>
      <canvas ref={canvas} className="kc-onb-flight" aria-hidden="true" />
    </div>
  )
}

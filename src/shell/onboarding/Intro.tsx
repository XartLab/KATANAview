// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { playHello } from './hello-thread'

/** 开场：一笔写出 hello，松开成一根线，落成右边图表的真实走势。按键或点击快进，不跳断。 */
export function Intro({ onAsk, onDone }: { onAsk: () => void; onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const hurry = useRef<() => void>(undefined)
  const [landed, setLanded] = useState(false)
  const ask = useEffectEvent(onAsk)
  const finish = useEffectEvent(onDone)
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (landed) return
    event.preventDefault()
    event.stopPropagation()
    hurry.current?.()
  })

  useEffect(() => {
    if (!canvas.current) return
    const play = playHello(
      canvas.current,
      () => document.querySelector<HTMLCanvasElement>('.kc-app .kv-chart canvas'),
      () => setLanded(true),
      ask,
      finish,
    )
    hurry.current = play.hurry
    window.addEventListener('keydown', key, true)
    return () => {
      play.stop()
      window.removeEventListener('keydown', key, true)
    }
  }, [])

  return (
    <div className="kc-onb-intro" data-landed={landed || undefined} onPointerDown={() => hurry.current?.()}>
      <canvas ref={canvas} className="kc-onb-thread" role="img" aria-label="hello" />
    </div>
  )
}

// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'

// 「重放当天」共用的零件（钱往哪走、连板回放，#3124）：12 秒从开盘匀速走到最后，照复盘吧「盘中资金动向」的重放。

const REPLAY_MS = 12_000

/** step 拿到走了几成（0–1），走到头回 true 就停。时间本来就是匀速的，不加缓动。 */
export function useReplay(step: (ratio: number) => boolean) {
  const [playing, setPlaying] = useState(false)
  const run = useEffectEvent((elapsed: number) => {
    if (step(Math.min(1, elapsed / REPLAY_MS))) setPlaying(false)
  })
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const start = performance.now()
    const tick = (now: number) => {
      run(now - start)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])
  return [playing, setPlaying] as const
}

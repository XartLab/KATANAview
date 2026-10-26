// SPDX-License-Identifier: AGPL-3.0-only
import { useEffectEvent, useLayoutEffect, useState } from 'react'
import { LOADING_DELAY_MS, startLoadingGate } from './loading-gate'
import { LoadingSkeleton } from './LoadingSkeleton'

// 「在等」的那一段：挂上去就开始计时，delay 之后才画骨架，之前什么也不画。卸载时（内容到了）把「骨架出没出过」交给 onSettled，
// 由外面的 Loading / LoadingBoundary 决定内容要不要揭示。挂上时先交一次 false，清掉上一轮的揭示（Suspense 会把已出现过的内容留着再藏起来）。

export function LoadingWait({
  label,
  lines,
  delay = LOADING_DELAY_MS,
  onSettled,
}: {
  label?: string
  lines: number
  delay?: number
  onSettled: (shown: boolean) => void
}) {
  const [shown, setShown] = useState(false)
  const settled = useEffectEvent(onSettled)
  useLayoutEffect(() => {
    settled(false)
    const gate = startLoadingGate(delay, () => setShown(true))
    return () => {
      settled(gate.stop())
    }
  }, [delay])
  return shown ? <LoadingSkeleton label={label} lines={lines} /> : null
}

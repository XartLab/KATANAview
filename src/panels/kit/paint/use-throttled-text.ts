// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'

// 读屏摘要的限频（#474，参考 #470 R-03）：行情每秒变几次，摘要文字最快每 ms 毫秒写一次 DOM，文字没变就不写。
// 间隔思路取自 Highcharts 的动态数据播报限频（announceNewData 最多每 5 秒一次，2026-10-23 读自其「Accessible dynamic data」文档）；
// 这里不播报，只在聚焦时作为描述读出，所以 1 到 2 秒就够。第一次变化立刻写（上次写入的时刻从很早算）。

/** 返回限频之后的文字：文字变了、且距上次写入满 ms 毫秒才更新，期间只留最新的一份。 */
export function useThrottledText(text: string, ms: number): string {
  const [shown, setShown] = useState(text)
  const wroteAt = useRef(-Infinity)
  useEffect(() => {
    if (text === shown) return
    const wait = Math.max(0, wroteAt.current + ms - performance.now())
    const timer = setTimeout(() => {
      wroteAt.current = performance.now()
      setShown(text)
    }, wait)
    return () => clearTimeout(timer)
  }, [text, shown, ms])
  return shown
}

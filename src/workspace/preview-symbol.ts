// SPDX-License-Identifier: AGPL-3.0-only
import { startTransition, useEffect, useState } from 'react'

// 初始化界面悬停时让工作台「看一眼」某个品种：只改画出来的，不进工作区、不落盘。

let current: string | null = null
const listeners = new Set<() => void>()

export function setPreviewSymbol(symbol: string | null): void {
  if (symbol === current) return
  current = symbol
  for (const listener of listeners) listener()
}

/** 换品种要重画整个工作台：放进 transition，分小段画，不占住鼠标和动画。 */
export function usePreviewSymbol(): string | null {
  const [symbol, setSymbol] = useState(current)
  useEffect(() => {
    const follow = () => startTransition(() => setSymbol(current))
    follow()
    listeners.add(follow)
    return () => void listeners.delete(follow)
  }, [])
  return symbol
}

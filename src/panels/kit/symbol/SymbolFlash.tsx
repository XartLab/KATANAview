// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'

/** 品种换了的次数（首次渲染、换成没品种都不算）。 */
export function useSymbolFlash(symbol: string | null): number {
  const [shownSymbol, setShownSymbol] = useState(symbol)
  const [flash, setFlash] = useState(0)
  if (symbol !== shownSymbol) {
    setShownSymbol(symbol)
    if (symbol !== null) setFlash((count) => count + 1)
  }
  return flash
}

/** 联动换品种的闪烁（#1647），按组颜色亮一下；换一次 key 变一次，动画重新开始。画在品种框上，这一格不画品种框时画在组标记上（#2357）。 */
export function SymbolFlash({ count, group }: { count: number; group: string | null }) {
  if (count === 0) return null
  return <span key={count} className="kc-symbol-flash" data-group={group ?? ''} aria-hidden="true" />
}

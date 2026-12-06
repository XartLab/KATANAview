// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { token } from './css-token'
import type { ChartFeatureEnv } from './feature-env'
import { clearFocusedRange, rangeBand, useFocusedRange, type RangeBand } from './focused-range'

/** 图上框出的一段（focused-range.ts）：可画层跟着图挂上；只在图的品种对得上时画，换了品种就清掉。 */
export function useRangeBand({ api, ctx, symbol }: ChartFeatureEnv) {
  const id = ctx.instance.id
  const focused = useFocusedRange(id)
  const band = useRef<RangeBand | null>(null)
  useEffect(() => {
    if (!api) return
    const primitive = rangeBand(() => ({
      fill: token('--k-selectable-background-selected', 'rgba(255, 255, 255, 0.09)'),
      edge: token('--signal-amber', '#d6a548'),
    }))
    band.current = primitive
    const detach = api.attachPrimitive(primitive)
    return () => {
      detach()
      band.current = null
    }
  }, [api])
  useEffect(() => {
    if (focused && focused.symbol !== symbol) clearFocusedRange(id)
    band.current?.set(focused?.symbol === symbol ? { from: focused.from, to: focused.to } : null)
  }, [api, id, focused, symbol])
}

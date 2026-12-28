// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive } from '@katanaview/chart'
import type { BacktestTrade } from '../../../connections/sources/research'
import { barIndex } from './holding-strip'

export type ProtectionRail = { from: number; to: number; price: number; color: string; selected: boolean }

/** 柱间至少留 3px，持仓段要放得下两枚 10px 箭头。选中后始终显示。 */
export function showProtection(barSpacing: number, span: number, selected: boolean) {
  return selected || (barSpacing >= 3 && span >= 20)
}

// 结果只记录实际触发的那条线。跳空、推迟成交时不能用成交价或原定成交价代替。
export function protectionRails(
  trades: readonly Pick<BacktestTrade, 'open' | 'entryTime' | 'exitTime' | 'exitReason' | 'exitTrigger'>[],
  colors: { up: string; down: string },
  until = Number.POSITIVE_INFINITY,
  selected: number | null = null,
) {
  const rails: ProtectionRail[] = []
  for (const [index, { open, entryTime, exitTime, exitReason, exitTrigger }] of trades.entries()) {
    if (open || exitTime === null || exitTime > until || exitTrigger == null) continue
    if (exitReason !== 'stop-loss' && exitReason !== 'take-profit') continue
    rails.push({
      from: entryTime,
      to: exitTime,
      price: exitTrigger,
      selected: index === selected,
      color: exitReason === 'stop-loss' ? colors.down : colors.up,
    })
  }
  return rails
}

export function railLayer(rails: readonly ProtectionRail[]): ChartPrimitive {
  return {
    draw({ bars, ctx, dpr, visible, x, y, width, barSpacing }) {
      if (!bars.length) return
      const first = bars[Math.max(0, visible.from)]?.time
      const last = bars[Math.min(bars.length - 1, visible.to)]?.time
      ctx.save()
      for (const rail of rails) {
        if (rail.to < first || rail.from > last) continue
        const left = rail.from < bars[0].time ? 0 : x(barIndex(bars, rail.from, null))
        const right = rail.to > bars[bars.length - 1].time ? width : x(barIndex(bars, rail.to, null))
        const span = Math.max(barSpacing, right - left)
        if (!showProtection(barSpacing, span, rail.selected)) continue
        ctx.fillStyle = rail.color
        ctx.fillRect(
          Math.round(((left + right - span) / 2) * dpr),
          Math.round(y(rail.price) * dpr),
          Math.max(1, Math.round(span * dpr)),
          Math.max(1, Math.round((rail.selected ? 2 : 1) * dpr)),
        )
      }
      ctx.restore()
    },
  }
}

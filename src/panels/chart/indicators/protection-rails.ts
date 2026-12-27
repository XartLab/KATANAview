// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive } from '@katanaview/chart'
import type { BacktestTrade } from '../../../connections/sources/research'
import { barIndex } from './holding-strip'

export type ProtectionRail = { from: number; to: number; price: number; color: string }

// 结果只记录实际触发的那条线。跳空、推迟成交时不能用成交价或原定成交价代替。
export function protectionRails(
  trades: readonly BacktestTrade[],
  colors: { up: string; down: string },
  until = Number.POSITIVE_INFINITY,
) {
  const rails: ProtectionRail[] = []
  for (const { open, entryTime, exitTime, exitReason, exitTrigger } of trades) {
    if (entryTime > until) continue
    if (open || exitTime === null || exitTrigger == null) continue
    if (exitReason !== 'stop-loss' && exitReason !== 'take-profit') continue
    rails.push({
      from: entryTime,
      to: exitTime,
      price: exitTrigger,
      color: exitReason === 'stop-loss' ? colors.down : colors.up,
    })
  }
  return rails
}

export function railLayer(rails: readonly ProtectionRail[]): ChartPrimitive {
  return {
    draw({ bars, ctx, dpr, visible, x, y, width, barSpacing }) {
      // 相邻柱不到一个显示像素时只保留箭头，避免多笔短线糊成一片。
      if (!bars.length || barSpacing < 1) return
      const first = bars[Math.max(0, visible.from)]?.time
      const last = bars[Math.min(bars.length - 1, visible.to)]?.time
      ctx.save()
      for (const rail of rails) {
        if (rail.to < first || rail.from > last) continue
        const left = rail.from < bars[0].time ? 0 : x(barIndex(bars, rail.from, null))
        const right = rail.to > bars[bars.length - 1].time ? width : x(barIndex(bars, rail.to, null))
        ctx.fillStyle = rail.color
        ctx.fillRect(
          Math.round(left * dpr),
          Math.round(y(rail.price) * dpr),
          Math.max(1, Math.round((right - left) * dpr)),
          Math.max(1, Math.round(dpr)),
        )
      }
      ctx.restore()
    },
  }
}

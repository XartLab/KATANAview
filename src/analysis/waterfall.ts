// SPDX-License-Identifier: AGPL-3.0-only

// 瀑布（#443）：从起点经若干加减到终点。纯函数：每根柱子从哪到哪；终点等于起点加各项。

export type WaterfallStep = { label: string; value: number }
export type WaterfallBar = { label: string; from: number; to: number; kind: 'total' | 'up' | 'down' }

export function waterfallBars(start: WaterfallStep, steps: readonly WaterfallStep[], end: string): WaterfallBar[] {
  const bars: WaterfallBar[] = [{ label: start.label, from: 0, to: start.value, kind: 'total' }]
  let level = start.value
  for (const step of steps) {
    bars.push({ label: step.label, from: level, to: level + step.value, kind: step.value < 0 ? 'down' : 'up' })
    level += step.value
  }
  bars.push({ label: end, from: 0, to: level, kind: 'total' })
  return bars
}

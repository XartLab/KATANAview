// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing, DrawingLayer } from '@katanaview/chart'

// 图上的绘图（#156）：每张图一个绘图层（引擎的 drawingLayer），快捷键（Esc、Delete）经这里找到它。
// 画好的图形按「面板 + 品种」记在这次运行里，换品种、重连再回来还在；存进工作区是下一步。

export const drawingLayers = new Map<string, DrawingLayer>()

const kept = new Map<string, readonly Drawing[]>()

const keyOf = (panel: string, symbol: string) => `${panel}\u0000${symbol}`

export function keptDrawings(panel: string, symbol: string): readonly Drawing[] {
  return kept.get(keyOf(panel, symbol)) ?? []
}

export function keepDrawings(panel: string, symbol: string, drawings: readonly Drawing[]): void {
  if (drawings.length === 0) kept.delete(keyOf(panel, symbol))
  else kept.set(keyOf(panel, symbol), drawings)
}

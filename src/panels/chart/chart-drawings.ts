// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing, DrawingLayer } from '@katanaview/chart'

// 图上的绘图（#156）：每张图一个绘图层（引擎的 drawingLayer），快捷键（Esc、Delete）和对象树经这里找到它。
// 画好的图形按「面板 + 品种」记在这次运行里，换品种、重连再回来还在；存进工作区是下一步。

export const drawingLayers = new Map<string, DrawingLayer>()

const kept = new Map<string, readonly Drawing[]>()
/** 每张图现在挂着的绘图层画的是哪个品种：对象树改了绘图，要按它记回去。 */
const liveSymbol = new Map<string, string>()
const listeners = new Map<string, Set<() => void>>()

const keyOf = (panel: string, symbol: string) => `${panel}\u0000${symbol}`

export function keptDrawings(panel: string, symbol: string): readonly Drawing[] {
  return kept.get(keyOf(panel, symbol)) ?? []
}

export function keepDrawings(panel: string, symbol: string, drawings: readonly Drawing[]): void {
  if (drawings.length === 0) kept.delete(keyOf(panel, symbol))
  else kept.set(keyOf(panel, symbol), drawings)
  for (const listener of listeners.get(panel) ?? []) listener()
}

/** 挂上 / 卸下一张图的绘图层（use-drawings 调）。 */
export function attachDrawingLayer(panel: string, symbol: string, layer: DrawingLayer): void {
  drawingLayers.set(panel, layer)
  liveSymbol.set(panel, symbol)
  for (const listener of listeners.get(panel) ?? []) listener()
}

export function detachDrawingLayer(panel: string, layer: DrawingLayer): void {
  if (drawingLayers.get(panel) !== layer) return
  drawingLayers.delete(panel)
  liveSymbol.delete(panel)
  for (const listener of listeners.get(panel) ?? []) listener()
}

const NONE: readonly Drawing[] = []

/** 这张图现在的绘图（没挂绘图层是空的）。绘图层每次改动都换一个新数组，可以直接当快照比较。 */
export function liveDrawings(panel: string): readonly Drawing[] {
  return drawingLayers.get(panel)?.drawings() ?? NONE
}

/** 绘图变了（画了、改了、删了、换了品种）就通知；返回退订的函数。 */
export function subscribeDrawings(panel: string, listener: () => void): () => void {
  const set = listeners.get(panel) ?? new Set()
  set.add(listener)
  listeners.set(panel, set)
  return () => {
    set.delete(listener)
    if (set.size === 0 && listeners.get(panel) === set) listeners.delete(panel)
  }
}

/** 对象树改一个绘图：换进绘图层、记下来。图没挂绘图层时什么也不做。 */
function replaceDrawings(panel: string, next: (list: readonly Drawing[]) => readonly Drawing[]): void {
  const layer = drawingLayers.get(panel)
  const symbol = liveSymbol.get(panel)
  if (!layer || symbol === undefined) return
  const drawings = next(layer.drawings())
  layer.setDrawings(drawings)
  keepDrawings(panel, symbol, drawings)
}

export function patchDrawing(panel: string, id: string, patch: { hidden?: boolean; locked?: boolean }): void {
  replaceDrawings(panel, (list) => list.map((d) => (d.id === id ? { ...d, ...patch } : d)))
}

/** 锁定的不删（跟 Delete 键一样）。 */
export function removeDrawing(panel: string, id: string): void {
  replaceDrawings(panel, (list) => list.filter((d) => d.id !== id || d.locked === true))
}

export function selectDrawing(panel: string, id: string): void {
  drawingLayers.get(panel)?.select(id)
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing, DrawingLayer, DrawingStyle } from '@katanaview/chart'

// 图上的绘图（#156）：每张图一个绘图层（引擎的 drawingLayer），快捷键（Esc、Delete）和对象树经这里找到它。
// 画好的图形按品种存进面板（工作区存档，照 TradingView 布局里按品种存画图，#694），存的事由挂绘图层的一方给的 keep 做。

export const drawingLayers = new Map<string, DrawingLayer>()

/** 每张图把改过的绘图存回去的办法（挂绘图层时给）：对象树改了绘图也走它。 */
const keepers = new Map<string, (drawings: readonly Drawing[]) => void>()
const listeners = new Map<string, Set<() => void>>()

const notify = (panel: string) => {
  for (const listener of listeners.get(panel) ?? []) listener()
}

/** 绘图层改了绘图（落点、拖完、删除）：存下来，通知对象树。 */
export function drawingsChanged(panel: string, drawings: readonly Drawing[]): void {
  keepers.get(panel)?.(drawings)
  notify(panel)
}

/** 挂上 / 卸下一张图的绘图层（use-drawings 调）。 */
export function attachDrawingLayer(
  panel: string,
  layer: DrawingLayer,
  keep: (drawings: readonly Drawing[]) => void,
): void {
  drawingLayers.set(panel, layer)
  keepers.set(panel, keep)
  notify(panel)
}

export function detachDrawingLayer(panel: string, layer: DrawingLayer): void {
  if (drawingLayers.get(panel) !== layer) return
  drawingLayers.delete(panel)
  keepers.delete(panel)
  notify(panel)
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
  if (!layer) return
  const drawings = next(layer.drawings())
  layer.setDrawings(drawings)
  drawingsChanged(panel, drawings)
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

/** 现在选中的绘图 id：恰好选中一个才有（多选批量改不在 #1039，编辑条只管一个）；没挂绘图层、没选中、选了几个都是 null。 */
export function selectedDrawingId(panel: string): string | null {
  const ids = drawingLayers.get(panel)?.selection() ?? []
  return ids.length === 1 ? ids[0] : null
}

/** 选中变了（绘图层不自己通知，宿主调了单击、Esc、选中之后告诉订阅的一方）：编辑条跟着出现或收起。 */
export function selectionChanged(panel: string): void {
  notify(panel)
}

/**
 * 改一个绘图的样式（编辑条、模板）：next 拿到绘图层里最新的那个绘图，给出新样式；text 给了就一并换文字（模板带文字的文字类）。
 * 换进绘图层、记下来，跟对象树改锁定、隐藏走同一条路。
 */
export function patchStyle(panel: string, id: string, next: (drawing: Drawing) => DrawingStyle, text?: string): void {
  replaceDrawings(panel, (list) =>
    list.map((d) => (d.id === id ? ({ ...d, style: next(d), ...(text !== undefined ? { text } : {}) } as Drawing) : d)),
  )
}

/** 设置窗改一个绘图（点、样式、文字、名字、可见性、种类整个换）：按 id 换进绘图层、记下来。图没挂绘图层或绘图没了什么也不做。 */
export function updateDrawing(panel: string, next: Drawing): void {
  replaceDrawings(panel, (list) => list.map((d) => (d.id === next.id ? next : d)))
}

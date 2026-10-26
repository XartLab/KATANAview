// SPDX-License-Identifier: AGPL-3.0-only
import { DRAWING_HIT, type Drawing, type DrawingLayer, type DrawingStyle, type NewDrawing } from '@katanaview/chart'
import { cloneAsNew, copyDrawings, hasClipboardDrawing, pasteAllAsNew } from './drawing-clipboard'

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

const NO_IDS: readonly string[] = []

/** 现在选中的绘图 id（多选是几个，编辑条对它们一起改）：没挂绘图层、没选中是空的。绘图层选中变了才换数组，可以直接当快照比较。 */
export function selectedDrawingIds(panel: string): readonly string[] {
  return drawingLayers.get(panel)?.selection() ?? NO_IDS
}

/** 选中变了（绘图层不自己通知，宿主调了单击、Esc、选中之后告诉订阅的一方）：编辑条跟着出现或收起。 */
export function selectionChanged(panel: string): void {
  notify(panel)
}

/**
 * 改一批绘图的样式（编辑条，多选时作用在整个选中；模板）：next 拿到绘图层里最新的那个绘图，给出新样式；text 给了就一并换文字
 * （模板带文字的文字类）。一次换进绘图层、记下来（只存一回），跟对象树改锁定、隐藏走同一条路。
 */
export function patchStyle(
  panel: string,
  ids: readonly string[],
  next: (drawing: Drawing) => DrawingStyle,
  text?: string,
): void {
  replaceDrawings(panel, (list) =>
    list.map((d) =>
      ids.includes(d.id) ? ({ ...d, style: next(d), ...(text !== undefined ? { text } : {}) } as Drawing) : d,
    ),
  )
}

/** 现在选中的全部绘图（多选也算；没挂绘图层、没选中是空的）。 */
export function selectedDrawings(panel: string): Drawing[] {
  const layer = drawingLayers.get(panel)
  if (!layer) return []
  const ids = layer.selection()
  return layer.drawings().filter((d) => ids.includes(d.id))
}

const newDrawingId = () => `dw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

/** 把新图形加到最上面，并选中它们（粘贴、克隆之后可以直接拖）；一次改动存一回。返回新图形的 id。 */
function insertDrawings(panel: string, news: readonly NewDrawing[]): string[] {
  const layer = drawingLayers.get(panel)
  if (!layer || news.length === 0) return []
  const added = news.map((item) => ({ ...item, id: newDrawingId() }) as Drawing)
  replaceDrawings(panel, (list) => [...list, ...added])
  const ids = added.map((d) => d.id)
  layer.select(ids)
  notify(panel)
  return ids
}

/** Ctrl+C / 右键「复制」：把选中的绘图放进剪贴板。没有选中的返回 false（按键留给浏览器复制文字）。 */
export function copySelected(panel: string, list: readonly Drawing[] = selectedDrawings(panel)): boolean {
  if (list.length === 0) return false
  copyDrawings(list)
  return true
}

/** Ctrl+V：剪贴板里的绘图落在同样的时间和价格上（跨品种也是），粘贴出来的是选中的。剪贴板是空的、图没挂绘图层返回 false。 */
export function pasteClipboard(panel: string): boolean {
  if (!hasClipboardDrawing() || !drawingLayers.has(panel)) return false
  return insertDrawings(panel, pasteAllAsNew()).length > 0
}

/** Ctrl+D / 右键「克隆」：给定的绘图（默认是选中的）各克隆一份，价格错开一点，克隆出来的是选中的。 */
export function cloneDrawings(panel: string, list: readonly Drawing[] = selectedDrawings(panel)): boolean {
  return insertDrawings(panel, cloneAsNew(list)).length > 0
}

/** 一批绘图一起改锁定、隐藏（右键菜单作用在整个选中）。 */
export function patchDrawings(
  panel: string,
  ids: readonly string[],
  patch: { hidden?: boolean; locked?: boolean },
): void {
  replaceDrawings(panel, (list) => list.map((d) => (ids.includes(d.id) ? { ...d, ...patch } : d)))
}

/** 一批绘图一起删；锁定的不删（跟 Delete 键一样）。 */
export function removeDrawings(panel: string, ids: readonly string[]): void {
  replaceDrawings(panel, (list) => list.filter((d) => !ids.includes(d.id) || d.locked === true))
}

/** 命中测试的 id（图表事件的 hovered、chartHitAt）是哪个绘图：不是绘图、或是落点 / 框选（不对着哪个绘图）的是 null。 */
export function drawingOfHit(hit: string | null | undefined): string | null {
  if (!hit?.startsWith(DRAWING_HIT) || hit === `${DRAWING_HIT}place`) return null
  return hit.slice(DRAWING_HIT.length)
}

/**
 * 鼠标中键点在绘图上：删掉点中的那一个（照 TradingView 的 Delete by middle-click，只删点中的，不管选中了别的几个）。
 * 锁定的不删（跟 Delete 键、编辑条、右键菜单一致），开着「锁定全部绘图」（allLocked）也不删（跟 Delete 键一致）。
 * 删了返回 true；没点在绘图上、点的是锁定的返回 false。
 */
export function removeDrawingAtHit(panel: string, hit: string | null | undefined, allLocked = false): boolean {
  if (allLocked) return false
  const id = drawingOfHit(hit)
  const drawing = id === null ? undefined : liveDrawings(panel).find((d) => d.id === id)
  if (!drawing || drawing.locked === true) return false
  removeDrawing(panel, drawing.id)
  return true
}

/** 删掉这张图上全部没锁定的绘图（绘图栏「清除」）。 */
export function removeAllDrawings(panel: string): void {
  replaceDrawings(panel, (list) => list.filter((d) => d.locked === true))
}

export type DrawingOrder = 'front' | 'forward' | 'backward' | 'back'

/** 层次靠数组里的位置：越靠后越在上面（画在最后、点击先命中）。 */
function reordered(list: readonly Drawing[], ids: readonly string[], dir: DrawingOrder): Drawing[] {
  const picked = list.filter((d) => ids.includes(d.id))
  const rest = list.filter((d) => !ids.includes(d.id))
  if (dir === 'front') return [...rest, ...picked]
  if (dir === 'back') return [...picked, ...rest]
  const next = [...list]
  if (dir === 'forward') {
    for (let i = next.length - 2; i >= 0; i--)
      if (ids.includes(next[i].id) && !ids.includes(next[i + 1].id)) [next[i], next[i + 1]] = [next[i + 1], next[i]]
  } else {
    for (let i = 1; i < next.length; i++)
      if (ids.includes(next[i].id) && !ids.includes(next[i - 1].id)) [next[i], next[i - 1]] = [next[i - 1], next[i]]
  }
  return next
}

/** 这几个绘图往这个方向挪一步（置顶、置底挪到头）会不会变；右键菜单据此灰掉动不了的项。 */
export function canReorder(list: readonly Drawing[], ids: readonly string[], dir: DrawingOrder): boolean {
  const next = reordered(list, ids, dir)
  return next.some((d, i) => d !== list[i])
}

/** 照 OpenTrader 的 reorderDrawingForSymbol：多选时选中的这些保持彼此的次序一起挪。 */
export function reorderDrawings(panel: string, ids: readonly string[], dir: DrawingOrder): void {
  replaceDrawings(panel, (list) => reordered(list, ids, dir))
}

/** 设置窗改一个绘图（点、样式、文字、名字、可见性、种类整个换）：按 id 换进绘图层、记下来。图没挂绘图层或绘图没了什么也不做。 */
export function updateDrawing(panel: string, next: Drawing): void {
  replaceDrawings(panel, (list) => list.map((d) => (d.id === next.id ? next : d)))
}

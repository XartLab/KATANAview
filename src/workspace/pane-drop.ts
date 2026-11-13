// SPDX-License-Identifier: AGPL-3.0-only
import { splitterTuning } from '../styles/motion'

// 拖面板重排布局（#1840）的几何：指针在目标格子里落在哪个区、松手后各区会占多大、放不放得下。纯函数，不碰 DOM。
// 行为参照 VS Code 编辑器组的拖放停靠（microsoft/vscode，MIT，src/vs/workbench/browser/parts/editor/editorDropTarget.ts，
// 2026-11-13 读：指针在编辑器组里按位置分上 / 下 / 左 / 右 / 中，边上的拆开、中间的并进去，落点用半透明块预览）。

export type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom'
export const DROP_ZONES: readonly DropZone[] = ['center', 'left', 'right', 'top', 'bottom']
export const isDropZone = (value: unknown): value is DropZone => DROP_ZONES.some((zone) => zone === value)

/**
 * 按住超过多少像素才算开始拖：4px，与设置栏拖动灵敏度同档（decisions.md 2026-11-12「设置栏」条；票 #1840 写死）。
 * 再小的话点标签、双击标题时手抖一下就进了拖动。
 */
export const DRAG_START_PX = 4

/** 离边多少比例以内算「拆开放进去」的边区：25%（票 #1840 写死）；VS Code 的编辑器组拖放取同一个量级（边区约四分之一）。 */
export const EDGE_FRACTION = 0.25

/** 指针（相对格子左上角的 x、y）落在格子的哪个区：离某条边 ≤25% 的是那一边，四角取离得更近的边，其余是中间。 */
export function dropZoneAt(x: number, y: number, width: number, height: number): DropZone {
  if (width <= 0 || height <= 0) return 'center'
  const u = x / width
  const v = y / height
  const edges: [DropZone, number][] = [
    ['left', u],
    ['right', 1 - u],
    ['top', v],
    ['bottom', 1 - v],
  ]
  const [zone, distance] = edges.reduce((best, edge) => (edge[1] < best[1] ? edge : best))
  return distance <= EDGE_FRACTION ? zone : 'center'
}

/** 这个区放得下吗：边区把格子一分为二，各 50%，每一半都不能小于分隔线拖动用的最小宽 / 高（中间是并成标签，永远放得下）。 */
export function zoneFits(zone: DropZone, size: { width: number; height: number }): boolean {
  const gap = splitterTuning.gapPx
  if (zone === 'left' || zone === 'right') return (size.width - gap) / 2 >= splitterTuning.minWidthPx
  if (zone === 'top' || zone === 'bottom') return (size.height - gap) / 2 >= splitterTuning.minHeightPx
  return true
}

export type ZoneRect = { x: number; y: number; width: number; height: number }

/** 松手后面板会占的矩形（相对格子左上角）：边区是切开的那一半（中间隔着分隔条的缝），中间是整格。 */
export function zoneRect(zone: DropZone, width: number, height: number): ZoneRect {
  const gap = splitterTuning.gapPx
  const halfWidth = (width - gap) / 2
  const halfHeight = (height - gap) / 2
  switch (zone) {
    case 'left':
      return { x: 0, y: 0, width: halfWidth, height }
    case 'right':
      return { x: halfWidth + gap, y: 0, width: halfWidth, height }
    case 'top':
      return { x: 0, y: 0, width, height: halfHeight }
    case 'bottom':
      return { x: 0, y: halfHeight + gap, width, height: halfHeight }
    case 'center':
      return { x: 0, y: 0, width, height }
  }
}

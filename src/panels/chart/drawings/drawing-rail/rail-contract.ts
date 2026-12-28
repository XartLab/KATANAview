// SPDX-License-Identifier: AGPL-3.0-only
// 绘图栏（图表左边）的数据契约：组件只认这几个类型，不读面板上下文；图表里由 ../use-drawing-rail.ts 从 ctx 填，组件工作台用夹具填。
import type { DrawingSync, MenuEntry } from '../../../kit/types'
import type { DrawingGroup } from '../drawings'

/** 拿在手里的绘图工具：sticky 是双击常驻，glyph 是图标 / 表情工具挑好的字形。 */
export type Armed = { tool: string; sticky: boolean; glyph?: string } | null

export type Magnet = 'off' | 'weak' | 'strong'

export type DrawingRailState = {
  collapsed: boolean
  cursor: string
  magnet: Magnet
  keepDrawing: boolean
  lockDrawings: boolean
  /** 绘图或指标藏着（「隐藏」按钮亮）。 */
  hidden: boolean
  favoritesStrip: boolean
  favorites: readonly string[]
  sync: DrawingSync
  drawings: number
  /** 没锁的绘图有几个（锁着的删不掉）。 */
  removable: number
  /** 图层（指标加比较的品种）有几个。 */
  layers: number
  /** 其中指标有几个。 */
  indicators: number
}

export type DrawingRailActions = {
  setCollapsed: (collapsed: boolean) => void
  setCursor: (cursor: string) => void
  setMagnet: (magnet: Magnet) => void
  toggleKeepDrawing: () => void
  toggleLockDrawings: () => void
  toggleFavoritesStrip: () => void
  setFavorites: (favorites: string[]) => void
  setSync: (sync: DrawingSync) => void
  clearDrawings: () => void
  clearLayers: () => void
  clearAll: () => void
}

export type DrawingRailProps = {
  groups: readonly DrawingGroup[]
  state: DrawingRailState
  actions: DrawingRailActions
  armed: Armed
  onArm: (armed: Armed) => void
  /** 光标菜单分隔线下面的项（长按显示数值浮窗）。 */
  cursorExtras: MenuEntry[]
  /** 「隐藏」菜单。 */
  hideMenu: MenuEntry[]
}

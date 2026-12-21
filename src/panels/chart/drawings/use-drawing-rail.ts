// SPDX-License-Identifier: AGPL-3.0-only
// 绘图栏的薄适配：从面板上下文读出 drawing-rail/ 要的状态，动作照旧走 ctx.dispatch 与图上的绘图层。
import type { PanelContext } from '../../kit/types'
import { removeAllDrawings } from './chart-drawings'
import { indicatorLayers, removeDrawingsAndIndicators } from '../context-menu'
import type { DrawingRailActions, DrawingRailState, Magnet } from './drawing-rail/rail-contract'
import { hideEntries, set, toggle, valuesTooltipEntry } from '../shared'
import { useLiveDrawings } from '../use-publish-objects'

export function useDrawingRail(ctx: PanelContext) {
  const { settings } = ctx
  const drawings = useLiveDrawings(ctx.instance.id)
  const state: DrawingRailState = {
    collapsed: settings.railCollapsed === true,
    cursor: String(settings.cursor),
    magnet: settings.magnet as Magnet,
    keepDrawing: settings.keepDrawing === true,
    lockDrawings: settings.lockDrawings === true,
    hidden: settings.hideDrawings === true || settings.hideIndicators === true,
    favoritesStrip: settings.showFavoritesStrip === true,
    favorites: settings.drawingFavorites as string[],
    sync: ctx.drawingSync,
    drawings: drawings.length,
    removable: drawings.filter((drawing) => drawing.locked !== true).length,
    layers: ctx.instance.config.layers.length,
    indicators: indicatorLayers(ctx).length,
  }
  const actions: DrawingRailActions = {
    setCollapsed: (collapsed) => set(ctx, 'railCollapsed', collapsed),
    setCursor: (cursor) => set(ctx, 'cursor', cursor),
    setMagnet: (magnet) => set(ctx, 'magnet', magnet),
    toggleKeepDrawing: () => toggle(ctx, 'keepDrawing'),
    toggleLockDrawings: () => toggle(ctx, 'lockDrawings'),
    toggleFavoritesStrip: () => toggle(ctx, 'showFavoritesStrip'),
    setFavorites: (favorites) => set(ctx, 'drawingFavorites', favorites),
    setSync: (mode) => ctx.dispatch({ type: 'drawingSync', mode }),
    clearDrawings: () => removeAllDrawings(ctx.instance.id),
    clearLayers: () => ctx.dispatch({ type: 'clearLayers' }),
    clearAll: () => removeDrawingsAndIndicators(ctx),
  }
  return { state, actions, cursorExtras: [valuesTooltipEntry(ctx)], hideMenu: hideEntries(ctx) }
}

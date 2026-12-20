// SPDX-License-Identifier: AGPL-3.0-only
import type { PaneChange, PaneLayout } from '@katanaview/chart'
import type { Layer, PanelAction, Settings } from '../../kit/types'

// 副图的折叠、最大化与先后（照 TradingView 的窗格按钮）在面板里怎么存：
// 折叠记在各图层上（Layer.collapsed），最大化记在设置 maximizedPane（图层 id，空是没有），先后就是图层的先后（moveLayer）。
// 图上点按钮时图先改，再经 subscribePaneChanges 走到这里换成 panelAction 存下来；存下来的再整份放回图上（setPaneLayout 是幂等的）。

/** 存着的折叠与最大化 → 引擎的 PaneLayout。 */
export function storedPaneLayout(layers: readonly Layer[], settings: Settings): PaneLayout {
  const maximized = settings.maximizedPane
  return {
    collapsed: layers.filter((layer) => layer.collapsed === true).map((layer) => layer.id),
    maximized: typeof maximized === 'string' && maximized ? maximized : null,
  }
}

/** 图上改了窗格（PaneChange）→ 要存下来的 panelAction：只发与已存的不同的。 */
export function paneChangeActions(change: PaneChange, layers: readonly Layer[], settings: Settings): PanelAction[] {
  if (change.type === 'move') {
    const to = layers.findIndex((layer) => layer.id === change.over)
    return to < 0 ? [] : [{ type: 'moveLayer', id: change.id, to }]
  }
  const stored = storedPaneLayout(layers, settings)
  const actions: PanelAction[] = []
  for (const layer of layers) {
    const collapsed = change.layout.collapsed.includes(layer.id)
    if (collapsed !== stored.collapsed.includes(layer.id)) actions.push({ type: 'layer', id: layer.id, collapsed })
  }
  if (change.layout.maximized !== stored.maximized)
    actions.push({ type: 'set', key: 'maximizedPane', value: change.layout.maximized ?? '' })
  return actions
}

// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PanelHost } from '../panels/kit/host'
import { activeWorkspace } from './model'
import { editorRail } from './pane/backtest-dock'
import type { ConsoleController } from './store'

/** 编辑器和报告要留出正在供数的图，不能把图切到后台。 */
export function scriptPanel(controller: ConsoleController): PanelHost['showScriptPanel'] {
  return (chartId, kind, itemId) => {
    const { id, layout } = activeWorkspace(controller.store.state.workspace)
    const source = layout.panes.find((p) => p.widgets.some((w) => w.id === chartId && w.kind === 'chart'))
    if (!source) return { ok: false, message: t`没有联动的图表` }
    if (kind === 'backtest') {
      const report = controller.openBacktest(id, source.id, chartId, itemId)
      return report ? { ok: true, id: report } : { ok: false, message: t`放不下，请先关掉一个窗格` }
    }
    if (kind === 'paramMap') {
      const at = layout.panes.find((p) => p.widgets.some((w) => w.kind === kind))
      if (at) {
        controller.selectWidgetTab(
          id,
          at.id,
          at.widgets.findIndex((w) => w.kind === kind),
        )
        return { ok: true, id: at.id }
      }
      const added = controller.dropNewWidget(id, source.id, 'bottom', kind)
      return added ? { ok: true, id: added } : { ok: false, message: t`放不下，请先关掉一个窗格` }
    }
    const rail = editorRail(layout, source.id)
    const pane = layout.panes.find((p) => p.widgets.some((w) => w.kind === kind))
    const panel = pane?.widgets.find((w) => w.kind === kind)
    if (layout.maximizedPaneId) controller.maximizePane(id, layout.maximizedPaneId)
    if (panel && pane === source) {
      const moved = controller.movePanel(panel.id, rail?.id ?? source.id, rail ? 'center' : 'right')
      if (!moved.ok) return moved
    }
    const current = activeWorkspace(controller.store.state.workspace).layout.panes.find((p) => p.id === source.id)
    if (current)
      controller.selectWidgetTab(
        id,
        source.id,
        current.widgets.findIndex((w) => w.id === chartId),
      )
    if (panel && pane) {
      if (pane !== source) controller.selectWidgetTab(id, pane.id, pane.widgets.indexOf(panel))
      const linked = controller.panelAction(panel.id, { type: 'set', key: 'chart', value: chartId })
      if (!linked.ok) return linked
      if (itemId) return controller.panelAction(panel.id, { type: 'set', key: 'file', value: itemId })
      return { ok: true, id: panel.id }
    }
    const settings = { chart: chartId, file: itemId ?? '' }
    const added = controller.dropNewWidget(id, rail?.id ?? source.id, rail ? 'center' : 'right', kind, settings, {
      index: 0,
    })
    return added ? { ok: true, id: added } : { ok: false, message: t`放不下，请先关掉一个窗格` }
  }
}

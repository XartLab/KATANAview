// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '../workspace/model'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { showPanel } from './PanelRail'

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

describe('右侧图标栏', () => {
  it('没开就开，开过再点切过去、不开第二份', () => {
    const controller = createConsoleController(memory())
    const workspace = () => controller.activeWorkspace()
    const widgets = () => workspace().layout.panes.flatMap((pane) => pane.widgets)
    const active = () =>
      workspace()
        .layout.panes.map((pane) => pane.widgets[pane.activeWidgetIndex]?.kind)
        .filter(Boolean)
    showPanel(controller, workspace(), 'alerts')
    showPanel(controller, workspace(), 'objects')
    expect(active()).toContain('objects')
    const count = widgets().length
    showPanel(controller, workspace(), 'alerts')
    expect(widgets()).toHaveLength(count)
    expect(active()).toContain('alerts')
  })
})

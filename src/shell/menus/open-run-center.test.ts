// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { CATALOG, CATALOG_ITEMS } from '../../panels/catalog'
import { catalogSections, openPanels } from '../../panels/catalog-view'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '../../workspace/model'
import type { StoragePort } from '../../workspace/model'
import { createConsoleController } from '../../workspace/store'
import { openRunCenter } from './open-run-center'
import { quickSearchEntries, searchQuickSearch } from './quick-search-model'

// 用户实测八轮找不到运行中心：顶栏固定入口不用先选品种，搜索按常见说法找得到。

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

describe('搜索找得到运行中心', () => {
  const words = ['运行中心', '策略运行', '运行策略', '挂策略', '自动交易', '模拟盘']

  it.each(words)('面板目录搜「%s」', (query) => {
    const { sections } = catalogSections(CATALOG, { market: 'all', query, isBuilt: () => true })
    expect(sections.flatMap((section) => section.items.map((item) => item.kind))).toContain('runCenter')
  })

  it.each(words)('命令搜索搜「%s」', (query) => {
    const entries = quickSearchEntries({
      drawingTools: [],
      indicators: [],
      panels: CATALOG_ITEMS,
      timeframes: [],
      settingsPages: [],
      workspaces: [],
      layout: null,
      chart: null,
    } as unknown as Parameters<typeof quickSearchEntries>[0])
    expect(searchQuickSearch(entries, query).map((hit) => hit.entry.id)).toContain('panel:runCenter')
  })
})

describe('顶栏「运行中心」', () => {
  const setup = () => {
    const controller = createConsoleController(memory())
    const workspaceId = controller.store.state.workspace.activeWorkspaceId
    const where = () => openPanels(controller.activeWorkspace().layout.panes).get('runCenter')
    const count = () =>
      controller
        .activeWorkspace()
        .layout.panes.flatMap((pane) => pane.widgets)
        .filter((w) => w.kind === 'runCenter').length
    return { controller, workspaceId, where, count }
  }

  it('没选品种也打得开，放进最大的一格，不管焦点在哪', () => {
    const { controller, workspaceId, where } = setup()
    // 从 p1 右边拆出一格再缩窄：左边大、右边小，焦点停在右边。
    expect(controller.splitPane(workspaceId, 'p1', 'right')).toBeTruthy()
    const side = controller.activeWorkspace().layout.focusedPaneId
    expect(side).not.toBe('p1')
    controller.resizeWorkspace(workspaceId, 0.75)

    expect(openRunCenter(controller, workspaceId)).toBe(workspaceId)
    expect(where()?.paneId).toBe('p1')
    expect(controller.activeWorkspace().layout.focusedPaneId).toBe('p1')
  })

  it('开着就跳过去，不再开第二个', () => {
    const { controller, workspaceId, where, count } = setup()
    openRunCenter(controller, workspaceId)
    const at = where()!
    controller.selectWidgetTab(workspaceId, at.paneId, 0)
    openRunCenter(controller, workspaceId)
    expect(count()).toBe(1)
    const pane = controller.activeWorkspace().layout.panes.find((item) => item.id === at.paneId)
    expect(pane?.activeWidgetIndex).toBe(at.index)
  })

  it('开在别的工作区：返回那个工作区', () => {
    const { controller, workspaceId } = setup()
    openRunCenter(controller, workspaceId)
    const next = controller.createWorkspace('ws-other')!
    expect(openRunCenter(controller, next)).toBe(workspaceId)
  })
})

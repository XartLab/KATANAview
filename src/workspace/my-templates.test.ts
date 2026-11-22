// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import {
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type ConsoleWorkspace,
  type StoragePort,
} from './model'
import { createConsoleController, PREFS_STORAGE_KEY } from './store'
import { withServiceConnections } from './test-connections'
import { applyMyTemplateAction, decodeMyTemplates, myTemplateWorkspace } from './templates'

// 我的模板（#2279）：把当前工作区存成模板，再从「从模板新建」里建出一个格子、面板、设置、联动组都一样的工作区。
vi.mock('../connections/service-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../connections/service-sources')>()
  const { simWire } = await import('../connections/test-service')
  const wire = simWire()
  const sources = actual.createServiceSources({ link: wire.link })
  sources.set([wire.info])
  return { ...actual, serviceSources: sources }
})

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

beforeAll(() => activateLocale('zh-CN'))

/** 工作区里比得上的那部分：分割树、每格的面板（种类、名字、品种、联动组、设置）、同步开关与市场；面板 id 不比（新建的换新 id）。 */
const shape = (workspace: ConsoleWorkspace) => ({
  tree: workspace.layout.tree,
  panes: workspace.layout.panes.map((pane) => ({
    id: pane.id,
    active: pane.activeWidgetIndex,
    widgets: pane.widgets.map(({ id: _id, ...widget }) => widget),
  })),
  market: workspace.market,
  sync: workspace.sync,
})
const widgetIds = (workspace: ConsoleWorkspace) =>
  workspace.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.id))

describe('我的模板（#2279）', () => {
  it('存下当前工作区，再从它新建：格子、面板、设置、联动组、市场都跟原来一样，名字是模板的名字', () => {
    const storage = memory()
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const controller = withServiceConnections(createConsoleController(storage))
    expect(controller.createWorkspaceFromTemplate('ws-built', 'crypto-standard')).toBe('ws-built')
    controller.setMarket('ws-built', 'crypto')
    const find = (id: string) => controller.store.state.workspace.workspaces.find((item) => item.id === id)!
    const chart = find('ws-built')
      .layout.panes.flatMap((pane) => pane.widgets)
      .find((widget) => widget.kind === 'chart')!
    controller.panelAction(chart.id, { type: 'group', group: 'B' })
    controller.panelAction(chart.id, { type: 'rename', title: '主图' })
    const original = find('ws-built')
    expect(original.layout.panes.flatMap((pane) => pane.widgets).find((w) => w.id === chart.id)?.group).toBe('B')

    const saved = controller.saveWorkspaceTemplate('ws-built', '  我的盯盘  ')
    expect(saved.ok).toBe(true)
    const mine = controller.store.state.prefs.workspaceTemplates ?? []
    expect(mine.map((item) => item.name)).toEqual(['我的盯盘'])
    // 存在个人偏好里（跟账户走，同决策记录 0022 的目标组合）
    expect(JSON.parse(storage.getItem(PREFS_STORAGE_KEY)!).workspaceTemplates).toHaveLength(1)

    expect(controller.createWorkspaceFromTemplate('ws-from-mine', mine[0].id)).toBe('ws-from-mine')
    const copy = find('ws-from-mine')
    expect(copy.name).toBe('我的盯盘')
    expect(copy.autoName).toBeUndefined()
    expect(shape(copy)).toEqual(shape(original))
    // 面板换了新 id：改新的不会改到原来的
    expect(widgetIds(copy).some((id) => widgetIds(original).includes(id))).toBe(false)

    // 重新打开（从存储读回来）还在
    const reloaded = withServiceConnections(createConsoleController(storage))
    expect((reloaded.store.state.prefs.workspaceTemplates ?? []).map((item) => item.name)).toEqual(['我的盯盘'])

    // 删掉以后就没了，用它的编号也建不出来
    controller.removeWorkspaceTemplate(mine[0].id)
    expect(controller.store.state.prefs.workspaceTemplates).toEqual([])
    expect(controller.createWorkspaceFromTemplate('ws-gone', mine[0].id)).toBeNull()
  })

  it('不存画图与回放会话：模板只是格子、面板与设置', () => {
    const base = emptyWorkspaceState().workspaces[0]
    const workspace: ConsoleWorkspace = {
      ...base,
      replay: { symbol: 'BTCUSDT.BINANCE' } as unknown as ConsoleWorkspace['replay'],
      layout: {
        ...base.layout,
        panes: [
          {
            id: 'p1',
            activeWidgetIndex: 0,
            widgets: [
              {
                id: 'w1',
                kind: 'chart',
                symbol: 'BTCUSDT.BINANCE',
                group: 'A',
                config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
                drawings: { 'BTCUSDT.BINANCE': [{} as never] },
              },
            ],
          },
          base.layout.panes[1],
        ],
      },
    }
    const result = applyMyTemplateAction([], { type: 'save', name: '带画图', workspace }, () => 'my-1')
    expect(result.ok).toBe(true)
    const back = myTemplateWorkspace(result.ok ? result.list[0] : { id: '', name: '', workspace: '' })!
    expect(back.layout.panes[0].widgets[0].drawings).toBeUndefined()
    expect(back.replay).toBeUndefined()
    expect(back.layout.panes[0].widgets[0].symbol).toBe('BTCUSDT.BINANCE')
  })

  it('名字要是 1 到 64 个字、不重名，最多 20 份；读存档时形状不对的丢掉', () => {
    const workspace = emptyWorkspaceState().workspaces[0]
    let n = 0
    const newId = () => `my-${++n}`
    expect(applyMyTemplateAction([], { type: 'save', name: '   ', workspace }, newId).ok).toBe(false)
    const first = applyMyTemplateAction([], { type: 'save', name: 'A', workspace }, newId)
    const list = first.ok ? first.list : []
    expect(list).toHaveLength(1)
    expect(applyMyTemplateAction(list, { type: 'save', name: 'A', workspace }, newId).ok).toBe(false)
    let full = list
    for (let index = 0; index < 19; index++) {
      const next = applyMyTemplateAction(full, { type: 'save', name: `T${index}`, workspace }, newId)
      full = next.ok ? next.list : full
    }
    expect(full).toHaveLength(20)
    expect(applyMyTemplateAction(full, { type: 'save', name: '再来一个', workspace }, newId).ok).toBe(false)

    expect(decodeMyTemplates(JSON.parse(JSON.stringify(full)))).toEqual(full)
    expect(decodeMyTemplates(null)).toEqual([])
    expect(
      decodeMyTemplates([
        { id: 'x', name: 'y', workspace: 3 },
        { id: 'bad id!', name: 'z', workspace: '{}' },
      ]),
    ).toEqual([])
  })
})

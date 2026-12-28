// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { serviceSources } from '../connections/sources/service-sources'
import { simWire } from '../connections/service/test-service'
import { activateLocale } from '../i18n/i18n'
import {
  decodeWorkspaceState,
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type ConsoleWorkspace,
  type StoragePort,
} from './model'
import { createConsoleController, PREFS_STORAGE_KEY } from './store'
import { withServiceConnections } from './monitors/test-connections'
import { applyMyTemplateAction, decodeMyTemplates, myTemplateWorkspace } from './templates/templates'

// 我的模板（#2279）：把当前工作区存成模板，再从「从模板新建」里建出一个格子、面板、设置、联动组都一样的工作区。
const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

// 品种与数据源走本机服务：把模拟行情的数据源说明交给全局的数据源清单，跑完清掉。
// 不用 vi.mock 换掉 service-sources：shared 项目不隔离（isolate: false），换过的模块会留在 worker 的模块缓存里，
// 先 import 了 connections/sources.ts 的模块从此读的是 mock 那一份，同一 worker 后面的文件 serviceSources.set 了也读不到（#2667 CI 红）。
beforeAll(async () => {
  serviceSources.set([simWire().info])
  await activateLocale('zh-CN')
})
afterAll(() => serviceSources.set([]))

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

  it('不存画图、白板与回放会话：模板只是格子、面板与设置', () => {
    const base = emptyWorkspaceState().workspaces[0]
    // 回放会话要是合法形状（decodeWorkspaceState 读得回来），不然存不存都读成没有，测不到。
    const replay: NonNullable<ConsoleWorkspace['replay']> = {
      scope: 'single',
      symbol: 'BTCUSDT.BINANCE',
      timeframe: '1m',
      start: 1_700_000_000_000,
      time: 1_700_000_600_000,
      step: null,
      speed: 1,
      peers: [],
    }
    const workspace: ConsoleWorkspace = {
      ...base,
      replay,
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
              {
                id: 'w2',
                kind: 'whiteboard',
                symbol: null,
                group: null,
                config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
                board: { elements: [], proposals: [] },
              },
            ],
          },
          base.layout.panes[1],
        ],
      },
    }
    // 原样存回存档时回放与白板都读得回来：下面读成没有是快照剥掉的，不是形状不对被丢的（画图那条是占位，这里先拿掉）。
    const plain = structuredClone(workspace)
    delete plain.layout.panes[0].widgets[0].drawings
    const kept = decodeWorkspaceState(
      serializeWorkspaceState({ ...emptyWorkspaceState(), activeWorkspaceId: plain.id, workspaces: [plain] }),
    )!.workspaces[0]
    expect(kept.replay).toEqual(replay)
    expect(kept.layout.panes[0].widgets[1].board).toEqual({ elements: [], proposals: [] })

    const result = applyMyTemplateAction([], { type: 'save', name: '带画图', workspace }, () => 'my-1')
    expect(result.ok).toBe(true)
    const back = myTemplateWorkspace(result.ok ? result.list[0] : { id: '', name: '', workspace: '' })!
    expect(back.layout.panes[0].widgets[0].drawings).toBeUndefined()
    expect(back.replay).toBeUndefined()
    expect(back.layout.panes[0].widgets[1].kind).toBe('whiteboard')
    expect(back.layout.panes[0].widgets[1].board).toBeUndefined()
    expect(back.layout.panes[0].widgets[0].symbol).toBe('BTCUSDT.BINANCE')
  })

  it('名字要是 1 到 64 个字、不重名，最多 50 份；读存档时形状不对的丢掉', () => {
    const workspace = emptyWorkspaceState().workspaces[0]
    let n = 0
    const newId = () => `my-${++n}`
    expect(applyMyTemplateAction([], { type: 'save', name: '   ', workspace }, newId).ok).toBe(false)
    const first = applyMyTemplateAction([], { type: 'save', name: 'A', workspace }, newId)
    const list = first.ok ? first.list : []
    expect(list).toHaveLength(1)
    expect(applyMyTemplateAction(list, { type: 'save', name: 'A', workspace }, newId).ok).toBe(false)
    let full = list
    for (let index = 0; index < 49; index++) {
      const next = applyMyTemplateAction(full, { type: 'save', name: `T${index}`, workspace }, newId)
      full = next.ok ? next.list : full
    }
    expect(full).toHaveLength(50)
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

  it('一份最多 20_000 个字符：超过的拒存，读存档时也丢掉', () => {
    const base = emptyWorkspaceState().workspaces[0]
    const sized = (chars: number): ConsoleWorkspace => ({
      ...base,
      layout: {
        ...base.layout,
        panes: [
          {
            ...base.layout.panes[0],
            widgets: [
              {
                id: 'w1',
                kind: 'chart',
                symbol: null,
                group: null,
                config: {
                  settings: { note: 'x'.repeat(chars) },
                  columns: [],
                  toolbar: { hidden: [], order: [] },
                  layers: [],
                  template: null,
                },
              },
            ],
          },
          base.layout.panes[1],
        ],
      },
    })
    const small = applyMyTemplateAction([], { type: 'save', name: '小', workspace: sized(15_000) }, () => 'my-s')
    expect(small.ok).toBe(true)
    if (small.ok) expect(small.list[0].workspace.length).toBeLessThanOrEqual(20_000)
    const big = applyMyTemplateAction([], { type: 'save', name: '大', workspace: sized(21_000) }, () => 'my-b')
    expect(big).toEqual({ ok: false, message: '这个工作区太大，存不成模板' })
    const tooBig = { id: 'my-b', name: '大', workspace: 'x'.repeat(20_001) }
    expect(decodeMyTemplates([tooBig])).toEqual([])
  })

  it('从我的模板建的工作区：来源指向这份模板，恢复默认布局回到存模板时的样子；模板删了就不能恢复', () => {
    const storage = memory()
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const controller = withServiceConnections(createConsoleController(storage))
    const find = (id: string) => controller.store.state.workspace.workspaces.find((item) => item.id === id)!
    // 审查的复现：用「标准」建，关掉自选格剩 4 格，存成模板，再从它新建。
    controller.createWorkspaceFromTemplate('ws-std', 'crypto-standard')
    expect(find('ws-std').origin).toEqual({ kind: 'template', template: 'crypto-standard' })
    const watchPane = find('ws-std').layout.panes.find((pane) => pane.widgets.some((w) => w.kind === 'watchlist'))!
    controller.closePane('ws-std', watchPane.id)
    expect(find('ws-std').layout.panes).toHaveLength(4)
    const saved = controller.saveWorkspaceTemplate('ws-std', '我的盯盘')
    const templateId = saved.ok ? saved.id! : ''
    // 快照里不带原工作区的来源
    const mine = controller.store.state.prefs.workspaceTemplates![0]
    expect(myTemplateWorkspace(mine)?.origin).toBeUndefined()

    controller.createWorkspaceFromTemplate('ws-mine', templateId)
    expect(find('ws-mine').origin).toEqual({ kind: 'myTemplate', template: templateId })
    expect(controller.resetLayoutBlocker('ws-mine')).toBeNull()
    const built = shape(find('ws-mine'))
    const builtIds = widgetIds(find('ws-mine'))
    controller.closePane('ws-mine', find('ws-mine').layout.panes[0].id)
    expect(find('ws-mine').layout.panes).toHaveLength(3)

    expect(controller.resetLayout('ws-mine')).toEqual({ ok: true })
    expect(find('ws-mine').layout.panes).toHaveLength(4)
    expect(shape(find('ws-mine')).tree).toEqual(built.tree)
    expect(shape(find('ws-mine')).panes).toEqual(built.panes)
    // 恢复出的面板换新 id，不跟别的从这份模板建的工作区撞
    expect(widgetIds(find('ws-mine')).some((id) => builtIds.includes(id))).toBe(false)
    expect(controller.undoLayout('ws-mine').ok).toBe(true)
    expect(find('ws-mine').layout.panes).toHaveLength(3)

    // 来源跟着存档走：重新打开还在
    const reloaded = withServiceConnections(createConsoleController(storage))
    expect(reloaded.store.state.workspace.workspaces.find((item) => item.id === 'ws-mine')?.origin).toEqual({
      kind: 'myTemplate',
      template: templateId,
    })

    controller.removeWorkspaceTemplate(templateId)
    expect(controller.resetLayoutBlocker('ws-mine')).toBe('建这个工作区的那份「我的模板」已经删掉了')
    expect(controller.resetLayout('ws-mine')).toEqual({
      ok: false,
      message: '建这个工作区的那份「我的模板」已经删掉了',
    })
  })
})

describe('模板库的收藏与最近用过（#2723）', () => {
  it('收藏、用模板建工作区记下时间，存进个人偏好，重开还在；删掉我的模板一起忘掉；新标签的默认首屏不算用过', () => {
    const storage = memory()
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const controller = withServiceConnections(createConsoleController(storage))
    controller.toggleTemplateFavorite('crypto-kline')
    expect(controller.createWorkspaceFromTemplate('ws-kline', 'crypto-kline')).toBe('ws-kline')
    controller.setMarket('ws-kline', 'cn')
    controller.activateWorkspace('ws-kline')
    // A 股的新标签按默认首屏（A 股复盘）建：不进最近用过。
    controller.createWorkspace('ws-new')
    const saved = controller.saveWorkspaceTemplate('ws-kline', '我的 K 线')
    const mine = saved.ok ? saved.id! : ''
    controller.toggleTemplateFavorite(mine)
    controller.createWorkspaceFromTemplate('ws-mine', mine)

    const reopened = withServiceConnections(createConsoleController(storage))
    const prefs = reopened.store.state.prefs
    expect(prefs.templateFavorites).toEqual([mine, 'crypto-kline'])
    expect(Object.keys(prefs.templateRecents ?? {}).sort()).toEqual(['crypto-kline', mine].sort())
    expect(JSON.parse(storage.getItem(PREFS_STORAGE_KEY)!).templateFavorites).toEqual([mine, 'crypto-kline'])

    reopened.removeWorkspaceTemplate(mine)
    expect(reopened.store.state.prefs.templateFavorites).toEqual(['crypto-kline'])
    expect(Object.keys(reopened.store.state.prefs.templateRecents ?? {})).toEqual(['crypto-kline'])
  })
})

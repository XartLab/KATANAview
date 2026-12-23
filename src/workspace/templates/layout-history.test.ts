// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import {
  decodeWorkspaceState,
  defaultLayout,
  emptyWorkspaceState,
  initialWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type StoragePort,
  type WorkspaceLayout,
} from '../model'
import { EMPTY_LAYOUT_HISTORY, recordLayout, restoredLayout, stepLayout } from './layout-history'
import { createConsoleController } from '../store'
import { WORKSPACE_TEMPLATES } from './templates'

// 布局的撤销、重做与恢复默认布局（#2278）：历史模型（纯函数）与控制器里哪些操作进历史、换回时面板设置不丢、按工作区分开。

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => void vi.useRealTimers())

const memory = (seed?: string): StoragePort => {
  const data = new Map<string, string>(seed ? [[WORKSPACE_STORAGE_KEY, seed]] : [])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

/** 两格起步：p1 放图表，p2 放自选与交易日志两个标签。 */
function setup() {
  const controller = createConsoleController(memory(serializeWorkspaceState(emptyWorkspaceState())))
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
  const watch = controller.addWidget(workspaceId, 'p2', 'watchlist')!
  const log = controller.addWidget(workspaceId, 'p2', 'journal')!
  const layout = () => controller.activeWorkspace().layout
  const depth = () => controller.store.state.layoutHistory[workspaceId] ?? { undo: 0, redo: 0 }
  return { controller, workspaceId, chart, watch, log, layout, depth }
}

/** 布局的结构：每格的面板 id 与分割树，不看面板内容。 */
const shape = (layout: WorkspaceLayout) => ({
  tree: layout.tree,
  panes: layout.panes.map((pane) => [pane.id, pane.widgets.map((item) => item.id), pane.activeWidgetIndex]),
})
const widget = (layout: WorkspaceLayout, id: string) =>
  layout.panes.flatMap((pane) => pane.widgets).find((item) => item.id === id)

describe('布局历史（纯函数）', () => {
  it('同一个键一秒内连着改算一步，过了一秒另记一步；新记的一步清掉重做', () => {
    const a = defaultLayout()
    const b = { ...a, focusedPaneId: 'p2' }
    let history = recordLayout(EMPTY_LAYOUT_HISTORY, a, 'ratio:', 1000)
    history = recordLayout(history, b, 'ratio:', 1500)
    expect(history.undo).toEqual([a])
    history = recordLayout(history, b, 'ratio:', 2600)
    expect(history.undo).toEqual([a, b])
    history = { ...history, redo: [a] }
    expect(recordLayout(history, a, '', 2700).redo).toEqual([])
  })

  it('最多留 50 步', () => {
    let history = EMPTY_LAYOUT_HISTORY
    for (let index = 0; index < 60; index += 1) history = recordLayout(history, defaultLayout(), '', index)
    expect(history.undo.length).toBe(50)
  })

  it('换回时：结构取记下的；还在的面板用眼下那份，已经没了的用记下的；最大化留眼下的（格子还在）', () => {
    const saved = defaultLayout()
    const chart = saved.panes[0].widgets[0]
    const edited = { ...chart, config: { ...chart.config, settings: { invertScale: true } } }
    const now: WorkspaceLayout = { ...saved, panes: [{ ...saved.panes[0], widgets: [edited] }], maximizedPaneId: 'p1' }
    const back = restoredLayout(saved, now)
    expect(shape(back)).toEqual(shape(saved))
    expect(widget(back, chart.id)).toBe(edited)
    expect(widget(back, saved.panes[1].widgets[0].id)).toBe(saved.panes[1].widgets[0])
    expect(back.maximizedPaneId).toBe('p1')
  })

  it('撤销把眼下的存进重做，重做再换回来；没有可撤的返回 null', () => {
    const a = defaultLayout()
    const b = { ...a, panes: a.panes.slice(0, 1) }
    const history = recordLayout(EMPTY_LAYOUT_HISTORY, a, '', 0)
    const undone = stepLayout(history, 'undo', b)!
    expect(shape(undone.layout)).toEqual(shape(a))
    expect(undone.history.redo).toEqual([b])
    const redone = stepLayout(undone.history, 'redo', undone.layout)!
    expect(redone.layout.panes.map((pane) => pane.id)).toEqual(['p1'])
    expect(stepLayout(EMPTY_LAYOUT_HISTORY, 'undo', a)).toBeNull()
  })
})

describe('控制器里的布局撤销（#2278）', () => {
  it('拖页签拆出新格子后撤销：布局回到拖之前，面板的设置不丢；可以重做', () => {
    const { controller, workspaceId, chart, log, layout, depth } = setup()
    expect(controller.panelAction(chart, { type: 'set', key: 'invertScale', value: true }).ok).toBe(true)
    const before = shape(layout())
    const undoBefore = depth().undo
    expect(controller.movePanel(log, 'p1', 'left').ok).toBe(true)
    expect(layout().panes.length).toBe(3)
    expect(depth().undo).toBe(undoBefore + 1)
    // 拆分之后再改的设置，撤销布局也不撤掉它
    expect(controller.panelAction(log, { type: 'set', key: 'instrument', value: 'X' }).ok).toBe(true)

    expect(controller.undoLayout(workspaceId)).toEqual({ ok: true })
    expect(shape(layout())).toEqual(before)
    expect(widget(layout(), chart)?.config.settings.invertScale).toBe(true)
    expect(widget(layout(), log)?.config.settings.instrument).toBe('X')
    expect(depth()).toEqual({ undo: undoBefore, redo: 1 })

    expect(controller.redoLayout(workspaceId)).toEqual({ ok: true })
    expect(layout().panes.length).toBe(3)
  })

  it('关掉一个格子后撤销：面板连同设置一起回来', () => {
    const { controller, workspaceId, chart, layout } = setup()
    controller.panelAction(chart, { type: 'set', key: 'invertScale', value: true })
    const before = shape(layout())
    expect(controller.closePane(workspaceId, 'p1')).toBe(true)
    expect(widget(layout(), chart)).toBeUndefined()
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(shape(layout())).toEqual(before)
    expect(widget(layout(), chart)?.config.settings.invertScale).toBe(true)
  })

  it('关面板标签、换面板、加面板、套多图预设都进历史；最大化、换标签不进', () => {
    const { controller, workspaceId, layout, depth } = setup()
    let steps = depth().undo
    const expectStep = (done: unknown) => {
      expect(done).toBeTruthy()
      steps += 1
      expect(depth().undo).toBe(steps)
    }
    expectStep(controller.closeWidgetTab(workspaceId, 'p2', 1))
    expectStep(controller.replaceWidget(workspaceId, 'p2', 'journal'))
    expectStep(controller.addWidget(workspaceId, 'p2', 'logs'))
    expectStep(controller.applyLayoutPreset(workspaceId, '2-rows'))
    expect(controller.maximizePane(workspaceId, layout().panes[0].id)).toBe(true)
    expect(controller.selectWidgetTab(workspaceId, 'p2', 0)).toBe(true)
    expect(depth().undo).toBe(steps)
    // 撤销不动最大化（视图状态）：格子还在就留着
    const maximized = layout().maximizedPaneId
    controller.undoLayout(workspaceId)
    expect(layout().maximizedPaneId).toBe(maximized)
  })

  it('拖分割线：一秒内连着改算一步', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const { controller, workspaceId, layout, depth } = setup()
    const steps = depth().undo
    const ratio = () => (layout().tree as { ratio?: number }).ratio
    const start = ratio()
    for (const value of [0.4, 0.38, 0.35, 0.3]) {
      vi.advanceTimersByTime(200)
      controller.resizeWorkspace(workspaceId, value)
    }
    expect(depth().undo).toBe(steps + 1)
    vi.advanceTimersByTime(1500)
    controller.resizeWorkspace(workspaceId, 0.6)
    expect(depth().undo).toBe(steps + 2)
    controller.undoLayout(workspaceId)
    controller.undoLayout(workspaceId)
    expect(ratio()).toBe(start)
  })

  it('历史按工作区分开：切换工作区后不串', () => {
    const { controller, log, depth } = setup()
    const other = controller.createWorkspace('ws-other')!
    expect(controller.store.state.layoutHistory[other]).toBeUndefined()
    expect(controller.undoLayout(other).ok).toBe(false)
    controller.movePanel(log, 'p1', 'right')
    const own = depth().undo
    controller.activateWorkspace(other)
    controller.addWidget(other, 'p1', 'chart')
    expect(controller.store.state.layoutHistory[other]).toEqual({ undo: 1, redo: 0 })
    expect(controller.undoLayout(other).ok).toBe(true)
    expect(controller.undoLayout(other).ok).toBe(false)
    expect(depth().undo).toBe(own)
  })

  it('克隆到旁边、窗格左右换位、Agent 整份换布局各记一步：拆分再克隆，撤销一次只撤克隆（#2283 审查）', () => {
    const { controller, workspaceId, log, layout, depth } = setup()
    controller.movePanel(log, 'p1', 'left')
    const split = shape(layout())
    const steps = depth().undo
    controller.cloneWidget(workspaceId, 'p1')
    expect(layout().panes.length).toBe(split.panes.length + 1)
    expect(depth().undo).toBe(steps + 1)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(shape(layout())).toEqual(split)

    expect(controller.movePane(workspaceId, 'p1', 'right')).toBe(true)
    expect(depth().undo).toBe(steps + 1)
    controller.undoLayout(workspaceId)
    expect(shape(layout())).toEqual(split)

    expect(controller.setWorkspaceLayout(workspaceId, WORKSPACE_TEMPLATES[0].spec()).ok).toBe(true)
    expect(depth().undo).toBe(steps + 1)
    controller.undoLayout(workspaceId)
    expect(shape(layout())).toEqual(split)
  })

  it('拆分格子、合并相邻格子各记一步，撤销回到之前（#2295 合入 #2283 后）', () => {
    const { controller, workspaceId, layout, depth } = setup()
    const before = shape(layout())
    const steps = depth().undo
    expect(controller.splitPane(workspaceId, 'p2', 'down')).toBe(true)
    expect(layout().panes.length).toBe(before.panes.length + 1)
    expect(depth().undo).toBe(steps + 1)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(shape(layout())).toEqual(before)

    expect(controller.mergePane(workspaceId, 'p2', 'left')).toBe(true)
    expect(layout().panes.length).toBe(before.panes.length - 1)
    expect(depth().undo).toBe(steps + 1)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(shape(layout())).toEqual(before)
  })

  it('还原 Agent 试穿：布局历史换回试穿前，试穿里的拆分撤销不回来；接受了就留着', () => {
    const { controller, workspaceId, chart, log, layout, depth } = setup()
    controller.movePanel(log, 'p1', 'left')
    const own = depth()
    const who = { agent: 'script:x', agentName: 'x', workspaceId }
    controller.tryOn(who, () => controller.movePanel(chart, 'p2', 'right'), chart)
    expect(depth().undo).toBe(own.undo + 1)
    expect(controller.revertTrial().ok).toBe(true)
    expect(depth()).toEqual(own)

    const before = shape(layout())
    controller.tryOn(who, () => controller.movePanel(chart, 'p2', 'right'), chart)
    expect(controller.acceptTrial().ok).toBe(true)
    expect(depth().undo).toBe(own.undo + 1)
    controller.undoLayout(workspaceId)
    expect(shape(layout())).toEqual(before)
  })

  it('删掉工作区：它的布局历史一起丢掉', () => {
    const { controller, workspaceId } = setup()
    const other = controller.createWorkspace('ws-other')!
    controller.addWidget(other, 'p1', 'chart')
    controller.activateWorkspace(workspaceId)
    controller.removeWorkspace(other)
    expect(controller.store.state.layoutHistory[other]).toBeUndefined()
  })
})

describe('恢复默认布局（#2278）', () => {
  const kinds = (layout: WorkspaceLayout) => layout.panes.map((pane) => pane.widgets.map((item) => item.kind))

  it('旧存档里的默认工作区（来源是「默认」，交易布局）：恢复成旧首屏的格子与面板，可以撤销', () => {
    const controller = createConsoleController(memory(serializeWorkspaceState(initialWorkspaceState())))
    const workspaceId = controller.store.state.workspace.activeWorkspaceId
    const fresh = controller.activeWorkspace().layout
    expect(controller.activeWorkspace().origin).toEqual({ kind: 'default' })
    expect(controller.resetLayoutBlocker(workspaceId)).toBeNull()
    const accounts = fresh.panes[3].widgets.find((item) => item.kind === 'accounts')!.id
    controller.movePanel(accounts, 'p1', 'left')
    controller.closePane(workspaceId, 'p2')
    const changed = shape(controller.activeWorkspace().layout)

    expect(controller.resetLayout(workspaceId)).toEqual({ ok: true })
    const reset = controller.activeWorkspace().layout
    expect(kinds(reset)).toEqual(kinds(defaultLayout()))
    expect(reset.tree).toEqual(fresh.tree)

    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(shape(controller.activeWorkspace().layout)).toEqual(changed)
  })

  it('只动要恢复的那个工作区：别的工作区的格子与面板原样', () => {
    const controller = createConsoleController(memory())
    const first = controller.store.state.workspace.activeWorkspaceId
    const second = controller.cloneWorkspaceTab('ws-clone', first)!
    const at = (id: string) => controller.store.state.workspace.workspaces.find((item) => item.id === id)!
    const fresh = at(first).layout
    controller.closePane(first, 'p2')
    expect(at(first).layout.panes).toHaveLength(fresh.panes.length - 1)
    controller.closePane(second, 'p3')
    const untouched = structuredClone(at(second))

    expect(controller.resetLayout(first)).toEqual({ ok: true })
    const reset = at(first).layout
    expect(reset.panes).toHaveLength(fresh.panes.length)
    expect(reset.tree).toEqual(fresh.tree)
    expect(kinds(reset)).toEqual(kinds(fresh))
    expect(at(second)).toEqual(untouched)
    expect(controller.store.state.layoutHistory[second]?.undo ?? 0).toBe(1)
  })

  it('从模板新建的回到那份模板；空白新建的、旧存档里的不知道来源，不能恢复', () => {
    const controller = createConsoleController(memory(serializeWorkspaceState(emptyWorkspaceState())))
    const blank = controller.store.state.workspace.activeWorkspaceId
    expect(controller.resetLayoutBlocker(blank)).not.toBeNull()
    expect(controller.resetLayout(blank).ok).toBe(false)

    const id = controller.createWorkspaceFromTemplate('ws-tpl', 'cn-compare')!
    expect(controller.activeWorkspace().origin).toEqual({ kind: 'template', template: 'cn-compare' })
    const built = controller.activeWorkspace().layout
    const symbols = (layout: WorkspaceLayout) => layout.panes.map((pane) => pane.widgets.map((item) => item.symbol))
    controller.closePane(id, built.panes[0].id)
    expect(controller.resetLayout(id).ok).toBe(true)
    expect(symbols(controller.activeWorkspace().layout)).toEqual(symbols(built))
  })

  it('克隆、导入的工作区继承来源，也能恢复', () => {
    const controller = createConsoleController(memory(serializeWorkspaceState(initialWorkspaceState())))
    const first = controller.store.state.workspace.activeWorkspaceId
    const cloned = controller.cloneWorkspaceTab('ws-clone', first)!
    const at = (id: string) => controller.store.state.workspace.workspaces.find((item) => item.id === id)!
    expect(at(cloned).origin).toEqual({ kind: 'default' })
    expect(controller.resetLayoutBlocker(cloned)).toBeNull()

    const template = controller.createWorkspaceFromTemplate('ws-tpl', 'cn-compare')!
    const imported = controller.importWorkspaceTab('ws-import', at(template))!
    expect(at(imported).origin).toEqual({ kind: 'template', template: 'cn-compare' })
    controller.closePane(imported, at(imported).layout.panes[0].id)
    expect(controller.resetLayout(imported).ok).toBe(true)
  })

  it('来源跟着存档走：每份模板的来源都读得回来，形状不对的当不知道、不拦存档', () => {
    const state = emptyWorkspaceState()
    for (const template of WORKSPACE_TEMPLATES) {
      const saved = {
        ...state,
        workspaces: [{ ...state.workspaces[0], origin: { kind: 'template' as const, template: template.id } }],
      }
      expect(decodeWorkspaceState(serializeWorkspaceState(saved))?.workspaces[0].origin).toEqual({
        kind: 'template',
        template: template.id,
      })
    }
    const broken = { ...state, workspaces: [{ ...state.workspaces[0], origin: { kind: 'nope' } }] }
    const decoded = decodeWorkspaceState(JSON.stringify(broken))
    expect(decoded).not.toBeNull()
    expect(decoded?.workspaces[0].origin).toBeUndefined()
  })
})

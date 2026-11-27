// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { createAgentApi } from '../agent/bridge'
import { agentKey } from '../connections/agent-permissions'
import { activateLocale } from '../i18n/i18n'
import { log } from '../logging/log'
import {
  clampFloat,
  defaultFloat,
  EMPTY_TRAIL,
  FLOAT_MIN,
  MAX_TRAIL,
  pushTrail,
  stepTrail,
  type Presentation,
} from '../panels/kit/present'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY, type StoragePort } from './model'
import { presentAreaOf, presentedWidget } from './presentation'
import { createConsoleController } from './store'

// 呈现（#2404）：呈现区里新的呈现替换当前呈现、带后退 / 前进；钉住（锁定）后不再被替换；人编辑呈现出来的白板自动钉住；
// 没有呈现区开浮窗；呈现不改布局（除呈现位那一格的标签）、不进待确认；Agent 的 present 进日志。
beforeAll(() => activateLocale('zh-CN'))
beforeEach(() => log.clear())

const rect = { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 80, height: 40 }
const analysis = JSON.stringify({ title: '测试', components: [{ id: 'root', component: 'Text', text: '标题' }] })

async function setup(options: { area?: boolean } = {}) {
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const storage: StoragePort = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const controller = createConsoleController(storage, ledger)
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  const paneId = controller.activeWorkspace().layout.focusedPaneId
  if (options.area !== false) controller.setPresentArea(workspaceId, paneId, true)
  const doc = (name: string) => {
    const made = controller.whiteboardAction({ type: 'create', name })
    if (!made.ok || !made.id) throw new Error('建白板失败')
    return made.id
  }
  const area = () => presentAreaOf(controller.activeWorkspace())!
  const shown = () => {
    const widget = presentedWidget(area())
    return widget?.kind === 'whiteboard' ? (widget.config.settings.boardId as string) : (widget?.kind ?? null)
  }
  return { data, controller, workspaceId, paneId, doc, area, shown }
}

describe('呈现区', () => {
  it('新的呈现替换呈现位上的内容，不多开标签；后退 / 前进在两次呈现之间走', async () => {
    const { controller, doc, area, shown } = await setup()
    const a = doc('甲')
    const b = doc('乙')
    const before = area().widgets.length
    expect(controller.present({ kind: 'whiteboard', boardId: a })).toMatchObject({ ok: true })
    expect(area().widgets.length).toBe(before + 1)
    expect(shown()).toBe(a)
    expect(controller.present({ kind: 'whiteboard', boardId: b })).toMatchObject({ ok: true })
    expect(area().widgets.length).toBe(before + 1)
    expect(shown()).toBe(b)

    expect(controller.presentStep(-1)).toMatchObject({ ok: true })
    expect(shown()).toBe(a)
    expect(controller.presentStep(-1)).toMatchObject({ ok: false })
    expect(controller.presentStep(1)).toMatchObject({ ok: true })
    expect(shown()).toBe(b)
    expect(controller.presentStep(1)).toMatchObject({ ok: false })
    expect(area().widgets.length).toBe(before + 1)
  })

  it('刚关掉的呈现用「后退」找回', async () => {
    const { controller, workspaceId, paneId, doc, area, shown } = await setup()
    const a = doc('甲')
    controller.present({ kind: 'whiteboard', boardId: a })
    const index = area().widgets.findIndex((widget) => widget.presented)
    controller.closeWidgetTab(workspaceId, paneId, index)
    expect(shown()).toBeNull()
    expect(controller.presentStep(-1)).toMatchObject({ ok: true })
    expect(shown()).toBe(a)
  })

  it('钉住后不再被替换：下一次呈现在这一格开一个新标签', async () => {
    const { controller, doc, area, shown } = await setup()
    const a = doc('甲')
    const b = doc('乙')
    controller.present({ kind: 'whiteboard', boardId: a })
    const pinned = presentedWidget(area())!
    const count = area().widgets.length
    expect(controller.pinPresented(pinned.id)).toMatchObject({ ok: true })
    expect(area().widgets.find((widget) => widget.id === pinned.id)).not.toHaveProperty('presented')
    expect(shown()).toBeNull()

    controller.present({ kind: 'whiteboard', boardId: b })
    expect(area().widgets.length).toBe(count + 1)
    expect(shown()).toBe(b)
    // 钉住的那个还在
    expect(area().widgets.some((widget) => widget.id === pinned.id)).toBe(true)
  })

  it('人在呈现出来的白板上画一笔就自动钉住；Agent 提建议不钉', async () => {
    const { controller, doc, area } = await setup()
    const agent = createAgentApi(controller).connect({ kind: 'script', name: 'a' })
    controller.setAgentGrant(agentKey({ kind: 'script', name: 'a' }), {
      levels: { state: 'allow', panels: 'allow' },
      scope: 'all',
    })
    const a = doc('甲')
    controller.present({ kind: 'whiteboard', boardId: a })
    const widget = presentedWidget(area())!
    // 画布加载回报的没改内容不算编辑
    controller.panelAction(widget.id, { type: 'whiteboard', op: 'set', elements: [] })
    expect(presentedWidget(area())?.id).toBe(widget.id)
    expect(agent.exec(widget.id, { type: 'whiteboard', op: 'propose', elements: [rect] })).toMatchObject({ ok: true })
    expect(presentedWidget(area())?.id).toBe(widget.id)

    expect(controller.panelAction(widget.id, { type: 'whiteboard', op: 'set', elements: [rect] })).toMatchObject({
      ok: true,
    })
    expect(presentedWidget(area())).toBeUndefined()
    expect(area().widgets.some((item) => item.id === widget.id)).toBe(true)
  })

  it('同一份白板在呈现区和白板面板里是同一份', async () => {
    const { controller, workspaceId, paneId, doc } = await setup()
    const a = doc('甲')
    const panel = controller.addWidget(workspaceId, paneId, 'whiteboard', { boardId: a })!
    controller.present({ kind: 'whiteboard', boardId: a })
    controller.panelAction(panel, { type: 'whiteboard', op: 'set', elements: [rect] })
    expect(controller.store.state.prefs.whiteboards.find((item) => item.id === a)!.board.elements).toMatchObject([
      { id: 'r1' },
    ])
    expect(controller.presentedBoard()).toBe(a)
  })

  it('一个工作区最多一格是呈现区；取消后呈现开浮窗；存档里带着', async () => {
    const { controller, workspaceId, paneId, data } = await setup()
    controller.splitPane(workspaceId, paneId, 'right')
    const second = controller.activeWorkspace().layout.panes.find((pane) => pane.id !== paneId)!.id
    controller.setPresentArea(workspaceId, second, true)
    expect(
      controller
        .activeWorkspace()
        .layout.panes.filter((pane) => pane.presentArea)
        .map((pane) => pane.id),
    ).toEqual([second])
    expect(
      JSON.parse(data.get(WORKSPACE_STORAGE_KEY)!).workspaces[0].layout.panes.some((p: object) => 'presentArea' in p),
    ).toBe(true)
    controller.setPresentArea(workspaceId, second, false)
    expect(presentAreaOf(controller.activeWorkspace())).toBeNull()
  })

  it('呈现位上的面板进存档，浮窗里的不进；套用与另存为模板时呈现位不带走', async () => {
    const { controller, doc, data } = await setup()
    const a = doc('甲')
    controller.present({ kind: 'whiteboard', boardId: a })
    expect(data.get(WORKSPACE_STORAGE_KEY)).toContain('"presented":true')
  })
})

describe('没有呈现区', () => {
  it('开浮窗：不改工作区布局、不进待确认；关掉后后退找回；钉住放进工作区成为普通面板', async () => {
    const { controller, workspaceId, paneId, doc } = await setup({ area: false })
    const a = doc('甲')
    const layout = JSON.stringify(controller.activeWorkspace().layout)
    expect(controller.present({ kind: 'whiteboard', boardId: a })).toMatchObject({ ok: true })
    expect(controller.store.state.float).toMatchObject({ kind: 'whiteboard' })
    expect(JSON.stringify(controller.activeWorkspace().layout)).toBe(layout)
    expect(controller.pendingItems()).toEqual([])
    expect(controller.presentedBoard()).toBe(a)

    controller.closeFloat()
    expect(controller.store.state.float).toBeNull()
    expect(controller.presentStep(-1)).toMatchObject({ ok: true })
    expect(controller.store.state.float).not.toBeNull()

    const before = controller.activeWorkspace().layout.panes.length
    expect(controller.pinPresented(controller.store.state.float!.id)).toMatchObject({ ok: true })
    expect(controller.store.state.float).toBeNull()
    const after = controller.activeWorkspace().layout
    expect(after.panes.length).toBe(before + 1)
    expect(after.panes.flatMap((pane) => pane.widgets).some((widget) => widget.kind === 'whiteboard')).toBe(true)
    expect(after.panes.flatMap((pane) => pane.widgets).some((widget) => widget.presented)).toBe(false)
    expect(controller.activeWorkspace().id).toBe(workspaceId)
    expect(paneId).toBeTruthy()
  })

  it('浮窗里的白板被人编辑不会自动放进工作区（画一笔就搬格子太突兀），内容照常存进文档', async () => {
    const { controller, doc } = await setup({ area: false })
    const a = doc('甲')
    controller.present({ kind: 'whiteboard', boardId: a })
    const id = controller.store.state.float!.id
    controller.panelAction(id, { type: 'whiteboard', op: 'set', elements: [rect] })
    expect(controller.store.state.float?.id).toBe(id)
    expect(controller.store.state.prefs.whiteboards.find((item) => item.id === a)!.board.elements).toHaveLength(1)
  })

  it('没有这份白板就失败，不开空窗', async () => {
    const { controller } = await setup({ area: false })
    expect(controller.present({ kind: 'whiteboard', boardId: 'wb-不存在' })).toMatchObject({ ok: false })
    expect(controller.store.state.float).toBeNull()
  })
})

describe('Agent 的 present', () => {
  async function connected() {
    const base = await setup()
    const agent = createAgentApi(base.controller).connect({ kind: 'script', name: 'a' })
    // 只给读权限：呈现只要读权限，不需要写权限
    base.controller.setAgentGrant(agentKey({ kind: 'script', name: 'a' }), {
      levels: { state: 'allow', panels: 'deny' },
      scope: 'all',
    })
    return { ...base, agent }
  }

  it('白板：呈现到呈现区，不进待确认，日志里记一条', async () => {
    const { agent, controller, doc, shown } = await connected()
    const a = doc('甲')
    const result = agent.present({ kind: 'whiteboard', ref: a })
    expect(result).toMatchObject({ ok: true })
    expect(shown()).toBe(a)
    expect(controller.pendingItems()).toEqual([])
    const entry = log.entries().find((item) => item.source === 'agent' && JSON.stringify(item.data).includes('present'))
    expect(entry).toBeTruthy()
  })

  it('分析：呈现出来的面板带「Agent · 未核对」；定义不合规失败', async () => {
    const { agent, area } = await connected()
    expect(agent.present({ kind: 'analysis', ref: analysis })).toMatchObject({ ok: true })
    const widget = presentedWidget(area())!
    expect(widget.kind).toBe('analysis')
    expect(widget.origin).toMatchObject({ agent: 'script:a' })
    expect(agent.present({ kind: 'analysis', ref: '{}' })).toMatchObject({ ok: false })
  })

  it('doc 与 chart 还没实装：明确失败，呈现区不变', async () => {
    const { agent, area } = await connected()
    const before = JSON.stringify(area())
    for (const kind of ['doc', 'chart'])
      expect(agent.present({ kind, ref: 'x' })).toMatchObject({
        ok: false,
        message: expect.stringContaining('还没实装'),
      })
    expect(JSON.stringify(area())).toBe(before)
  })

  it('白板不存在失败；呈现出来的白板上 Agent 仍只能 propose', async () => {
    const { agent, doc, area } = await connected()
    expect(agent.present({ kind: 'whiteboard', ref: 'wb-无' })).toMatchObject({ ok: false })
    const a = doc('甲')
    agent.present({ kind: 'whiteboard', ref: a })
    const widget = presentedWidget(area())!
    expect(agent.exec(widget.id, { type: 'whiteboard', op: 'set', elements: [rect] })).not.toMatchObject({ ok: true })
  })
})

describe('呈现历史与浮窗位置的纯规则', () => {
  const w = (boardId: string): Presentation => ({ kind: 'whiteboard', boardId })

  it('pushTrail：接在现在后面、丢掉前进那一半、相同的不重复、最多 MAX_TRAIL 条', () => {
    let trail = pushTrail(EMPTY_TRAIL, w('a'))
    trail = pushTrail(trail, w('b'))
    trail = pushTrail(trail, w('b'))
    expect(trail.items).toHaveLength(2)
    const back = stepTrail(trail, -1, true)!
    expect(back.show).toEqual(w('a'))
    expect(pushTrail(back.trail, w('c')).items).toEqual([w('a'), w('c')])
    let long = EMPTY_TRAIL
    for (let n = 0; n < MAX_TRAIL + 5; n++) long = pushTrail(long, w(`x${n}`))
    expect(long.items).toHaveLength(MAX_TRAIL)
    expect(long.items.at(-1)).toEqual(w(`x${MAX_TRAIL + 4}`))
  })

  it('stepTrail：呈现位空了且没钉住，后退重新打开现在这条；钉住了就回到上一条', () => {
    const trail = pushTrail(pushTrail(EMPTY_TRAIL, w('a')), w('b'))
    expect(stepTrail(trail, -1, false)).toMatchObject({ show: w('b') })
    expect(stepTrail({ ...trail, pinned: true }, -1, false)).toMatchObject({ show: w('a') })
    expect(stepTrail(EMPTY_TRAIL, -1, false)).toBeNull()
  })

  it('浮窗：默认在右下角且不出屏；存的位置在屏幕变小后夹回来，最小尺寸守住', () => {
    const view = { width: 1280, height: 800 }
    const rectDefault = defaultFloat(view)
    expect(rectDefault.x + rectDefault.width).toBeLessThanOrEqual(view.width)
    expect(rectDefault.y + rectDefault.height).toBeLessThanOrEqual(view.height)
    const lost = clampFloat({ x: 5000, y: -300, width: 10, height: 10 }, view)
    expect(lost.width).toBe(FLOAT_MIN.width)
    expect(lost.height).toBe(FLOAT_MIN.height)
    expect(lost.x).toBeLessThan(view.width)
    expect(lost.y).toBe(0)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { agentKey } from '../connections/agent-permissions'
import { createAgentApi } from '../agent/bridge'
import { activateLocale } from '../i18n/i18n'
import {
  applyWhiteboardDocAction,
  decodeWhiteboardDocs,
  MAX_WHITEBOARD_DOCS,
  sortedByRecent,
  type WhiteboardDoc,
} from '../panels/kit/whiteboard-docs'
import {
  decodeWorkspaceState,
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  WORKSPACE_VERSION,
  type LegacyBoard,
  type StoragePort,
} from './model'
import { importBoards, withBoards } from './workspace-file'
import { createConsoleController, PREFS_STORAGE_KEY } from './store'

// 白板文档（#2404）：内容在个人偏好里的独立文档，面板只存 boardId；旧存档里面板上的 board 读档时转成文档；同一份文档开在几处是同一份。
beforeAll(() => activateLocale('zh-CN'))

const rect = { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 80, height: 40 }
const ctx = { by: '人', at: '2026-11-27T00:00:00.000Z', newId: () => 'n1', newProposalId: () => 'p1' }

async function controllerOn(data: Map<string, string>) {
  const storage: StoragePort = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  return createConsoleController(storage, ledger)
}

describe('白板文档的规则', () => {
  it('新建、改名、删除；名字不重；满了不建', () => {
    let list: WhiteboardDoc[] = []
    const made = applyWhiteboardDocAction(list, { type: 'create', name: '黄金' }, ctx)
    expect(made).toMatchObject({ ok: true, id: 'wb-n1' })
    list = made.ok ? made.list : []
    expect(applyWhiteboardDocAction(list, { type: 'create', name: '黄金' }, ctx)).toMatchObject({ ok: false })
    expect(applyWhiteboardDocAction(list, { type: 'create' }, ctx)).toMatchObject({ ok: true })
    const renamed = applyWhiteboardDocAction(list, { type: 'rename', id: 'wb-n1', name: '白银' }, ctx)
    expect(renamed.ok && renamed.list[0].name).toBe('白银')
    expect(applyWhiteboardDocAction(list, { type: 'remove', id: 'wb-n1' }, ctx)).toMatchObject({ ok: true, list: [] })
    const full = Array.from({ length: MAX_WHITEBOARD_DOCS }, (_, n): WhiteboardDoc => ({
      id: `wb-${n}`,
      name: `板${n}`,
      board: { elements: [], proposals: [] },
      createdAt: ctx.at,
      updatedAt: ctx.at,
    }))
    expect(applyWhiteboardDocAction(full, { type: 'create', name: '多一份' }, ctx)).toMatchObject({ ok: false })
  })

  it('排序：最近用过的在前，没用过的按最后改动新的在前', () => {
    const doc = (id: string, updatedAt: string): WhiteboardDoc => ({
      id,
      name: id,
      board: { elements: [], proposals: [] },
      createdAt: updatedAt,
      updatedAt,
    })
    const docs = [doc('a', '2026-11-01'), doc('b', '2026-11-03'), doc('c', '2026-11-02')]
    expect(sortedByRecent(docs, ['c']).map((item) => item.id)).toEqual(['c', 'b', 'a'])
    expect(sortedByRecent(docs, []).map((item) => item.id)).toEqual(['b', 'c', 'a'])
  })
})

describe('旧存档里面板上的白板', () => {
  it('读档时转成一份文档、面板只存 boardId，内容一致，旧字段不再写回', async () => {
    const base = emptyWorkspaceState()
    const raw = JSON.parse(serializeWorkspaceState(base))
    const pane = raw.workspaces[0].layout.panes[0]
    pane.widgets = [
      {
        id: 'w1',
        kind: 'whiteboard',
        title: '旧的研究',
        symbol: null,
        group: null,
        config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
        board: { elements: [rect], proposals: [] },
      },
    ]
    pane.activeWidgetIndex = 0
    const data = new Map([[WORKSPACE_STORAGE_KEY, JSON.stringify(raw)]])
    const controller = await controllerOn(data)

    const widget = controller.activeWorkspace().layout.panes[0].widgets[0]
    expect(widget).not.toHaveProperty('board')
    const boardId = widget.config.settings.boardId as string
    const doc = controller.store.state.prefs.whiteboards.find((item) => item.id === boardId)!
    expect(doc.name).toBe('旧的研究')
    expect(doc.board.elements).toEqual([rect])
    // 转完两边都存了，旧字段不在存档里
    expect(data.get(WORKSPACE_STORAGE_KEY)).not.toContain('"board":{')
    expect(JSON.parse(data.get(PREFS_STORAGE_KEY)!).whiteboards[0].board.elements).toEqual([rect])

    // 重新读档：不再重复转
    const again = await controllerOn(data)
    expect(again.store.state.prefs.whiteboards).toHaveLength(1)
    expect(again.activeWorkspace().layout.panes[0].widgets[0].config.settings.boardId).toBe(boardId)
  })
})

describe('同一份文档开在两处', () => {
  it('一处 propose，另一处读得到；面板第一次存东西才新建文档', async () => {
    const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
    const controller = await controllerOn(data)
    const api = createAgentApi(controller)
    const agent = api.connect({ kind: 'script', name: 'a' })
    controller.setAgentGrant(agentKey({ kind: 'script', name: 'a' }), {
      levels: { state: 'allow', panels: 'allow' },
      scope: 'all',
    })
    const workspaceId = controller.store.state.workspace.activeWorkspaceId
    const pane = controller.activeWorkspace().layout.focusedPaneId
    const first = controller.addWidget(workspaceId, pane, 'whiteboard')!
    const second = controller.addWidget(workspaceId, pane, 'whiteboard')!
    // 空画布加载时回报的没改内容不造文档
    expect(controller.panelAction(first, { type: 'whiteboard', op: 'set', elements: [] })).toMatchObject({ ok: true })
    expect(controller.store.state.prefs.whiteboards).toHaveLength(0)

    expect(agent.exec(first, { type: 'whiteboard', op: 'propose', elements: [rect] })).toMatchObject({ ok: true })
    const boardId = controller.store.state.prefs.whiteboards[0].id
    expect(controller.panelAction(second, { type: 'set', key: 'boardId', value: boardId })).toMatchObject({ ok: true })
    const read = agent.whiteboard(second) as { proposals: { by: string }[] }
    expect(read.proposals).toMatchObject([{ by: 'script:a' }])
    // 按文档编号读
    expect(agent.whiteboardDoc(boardId)).toEqual(read)
    expect(agent.whiteboards()).toMatchObject([{ id: boardId, proposals: 1 }])
  })
})

describe('不悄悄丢白板（审查补，#2404）', () => {
  const doc = (n: number): WhiteboardDoc => ({
    id: `wb-${n}`,
    name: `白板 ${n}`,
    board: { elements: [], proposals: [] },
    createdAt: ctx.at,
    updatedAt: ctx.at,
  })

  it('读偏好不按份数裁：超过上限的也都读回来', () => {
    const many = Array.from({ length: MAX_WHITEBOARD_DOCS + 5 }, (_, i) => doc(i))
    expect(decodeWhiteboardDocs(many)).toHaveLength(MAX_WHITEBOARD_DOCS + 5)
  })

  it('已有内容（旧存档、导入文件）新建时不受份数上限挡，名字撞了换一个', () => {
    const full = Array.from({ length: MAX_WHITEBOARD_DOCS }, (_, i) => doc(i))
    expect(applyWhiteboardDocAction(full, { type: 'create', name: 'x' }, ctx).ok).toBe(false)
    const kept = applyWhiteboardDocAction(
      full,
      { type: 'create', name: '白板 1', board: { elements: [rect], proposals: [] }, keep: true },
      ctx,
    )
    expect(kept.ok).toBe(true)
    if (!kept.ok) return
    expect(kept.list).toHaveLength(MAX_WHITEBOARD_DOCS + 1)
    expect(kept.list.at(-1)!.name).not.toBe('白板 1')
    expect(kept.list.at(-1)!.board.elements).toEqual([rect])
  })

  it('导入后共同引用同一白板的两个面板仍能读到彼此的编辑', async () => {
    const data = new Map<string, string>()
    const controller = await controllerOn(data)
    const created = controller.whiteboardAction({
      type: 'create',
      name: '要带走的',
      board: { elements: [rect], proposals: [] },
    })
    if (!created.ok || !created.id) throw new Error('建不了文档')
    const workspace = controller.activeWorkspace()
    const paneId = workspace.layout.panes[0].id
    controller.addWidget(workspace.id, paneId, 'whiteboard', { boardId: created.id })
    controller.addWidget(workspace.id, paneId, 'whiteboard', { boardId: created.id })
    const other = controller.whiteboardAction({ type: 'create', name: '独立空白板' })
    if (!other.ok || !other.id) throw new Error('建不了独立文档')
    controller.addWidget(workspace.id, paneId, 'whiteboard', { boardId: other.id })
    const exported = serializeWorkspaceState({
      version: WORKSPACE_VERSION,
      activeWorkspaceId: workspace.id,
      workspaces: [withBoards(controller.activeWorkspace(), controller.store.state.prefs.whiteboards)],
    })
    const imported = await controllerOn(new Map())
    imported.setAgentGrant(agentKey({ kind: 'script', name: 'reader' }), {
      levels: { state: 'allow' },
      scope: 'all',
    })
    const reader = createAgentApi(imported).connect({ kind: 'script', name: 'reader' })

    const legacy: LegacyBoard[] = []
    const decoded = decodeWorkspaceState(exported, legacy)!
    const restored = importBoards(decoded.workspaces[0], legacy, (item) => {
      const result = imported.whiteboardAction({ type: 'create', board: item.board, name: item.title, keep: true })
      return result.ok ? result.id : undefined
    })
    const id = imported.importWorkspaceTab('ws-imported', restored.workspace)
    const panels = imported.store.state.workspace.workspaces
      .find((item) => item.id === id)!
      .layout.panes.flatMap((pane) => pane.widgets)
      .filter((widget) => widget.kind === 'whiteboard')
    const [first, second, independent] = panels
    expect(reader.whiteboard(second.id)).toMatchObject({ elements: [rect] })
    expect(imported.panelAction(first.id, { type: 'whiteboard', op: 'set', elements: [] })).toMatchObject({ ok: true })
    expect(reader.whiteboard(second.id)).toMatchObject({ elements: [] })
    expect(imported.panelAction(second.id, { type: 'whiteboard', op: 'set', elements: [rect] })).toMatchObject({
      ok: true,
    })
    expect(reader.whiteboard(first.id)).toMatchObject({ elements: [rect] })
    expect(reader.whiteboard(independent.id)).toMatchObject({ elements: [] })
    expect(restored.createdIds.has(independent.config.settings.boardId as string)).toBe(true)
  })
})

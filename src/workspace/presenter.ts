// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Prefs } from '../panels/kit/host'
import {
  EMPTY_TRAIL,
  MAX_PRESENT_LOG,
  pushTrail,
  sameShown,
  stepTrail,
  type FloatRect,
  type Presentation,
  type PresentRecord,
  type Trail,
} from '../panels/kit/present'
import type { ActionResult, PanelAction, PanelInstance, Settings } from '../panels/kit/types'
import type { WhiteboardOp } from '../panels/kit/whiteboard-model'
import {
  applyWhiteboardDocAction,
  touchRecent,
  type WhiteboardDocAction,
  type WhiteboardDocResult,
} from '../panels/kit/whiteboard-docs'
import { agentOrigin, stampAgent, type AgentWriter } from './agent-origin'
import { activeWorkspace, findWidget, inheritedLink, updateWidget, type WorkspaceState } from './model'
import { pinWidget, presentAreaOf, presentedWidget, presentInto, setPresentArea } from './presentation'

// 呈现与白板文档的控制器部分（#2404）。从 store.ts 拆出来，只靠下面 Deps 里的几样东西跟控制器打交道，状态都在控制器的 store 里：
// float（没有呈现区时的浮窗里的面板）、presentLog（对话里「已打开」的小卡）、trails（每个呈现位的后退 / 前进历史，不存档）。
// 呈现不走试穿、不走待确认（用户 2026-11-27 定：同发一张图）；呈现区里的面板是工作区存档的一部分（占着呈现位的带 presented），浮窗里的不存档。

export type PresentState = {
  workspace: WorkspaceState
  prefs: Prefs
  float: PanelInstance | null
  presentLog: readonly PresentRecord[]
  trails: Readonly<Record<string, Trail>>
}

type Deps<S extends PresentState> = {
  store: { readonly state: S; setState: (change: (current: S) => S) => void }
  update: (change: (current: WorkspaceState) => WorkspaceState) => boolean
  freshPrefs: () => Prefs
  commitPrefs: (prefs: Prefs) => void
  newInstanceWith: (kind: string, settings: Settings) => PanelInstance | null
  /** 浮窗钉住：放在聚焦的格子右边（跟「放到工作区」同一条路，进布局历史）。 */
  placeBeside: (workspaceId: string, paneId: string, widget: PanelInstance) => boolean
}

const fail = (message: string): ActionResult => ({ ok: false, message })
export const trailKey = (workspaceId: string, paneId: string | null) =>
  paneId === null ? 'float' : `${workspaceId}/${paneId}`
const stamp = () => new Date().toISOString()
const shortId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 8)

export function createPresenter<S extends PresentState>(deps: Deps<S>) {
  const { store } = deps
  const whiteboardFlushes = new Map<string, () => void>()

  const setTrail = (key: string, trail: Trail) =>
    store.setState((current) => ({ ...current, trails: { ...current.trails, [key]: trail } }))

  /** 现在往哪里呈现：当前工作区的呈现区（有的话），否则浮窗。 */
  const target = () => {
    const workspace = activeWorkspace(store.state.workspace)
    const area = presentAreaOf(workspace)
    return { workspace, area, key: trailKey(workspace.id, area?.id ?? null) }
  }

  const present = (what: Presentation, options: { session?: string; history?: boolean } = {}): ActionResult => {
    let widget: PanelInstance | null
    if (what.kind === 'whiteboard') {
      if (!store.state.prefs.whiteboards.some((doc) => doc.id === what.boardId)) return fail(t`没有这份白板`)
      widget = deps.newInstanceWith('whiteboard', { boardId: what.boardId })
    } else {
      widget = deps.newInstanceWith('analysis', { definition: what.definition })
      // Agent 交的分析定义是它写的东西：带上「Agent · 未核对」（#712），人核对过才算平台的。
      if (widget && what.agent) widget = stampAgent(widget, agentOrigin({ agent: what.agent }))
    }
    if (!widget) return fail(t`这个内容放不进面板（设置没通过校验）`)
    // 保存可能自动钉住呈现区的白板。保存之后重新选目标，避免替换刚刚钉住的面板。
    const before = target().area
    const outgoing = before ? presentedWidget(before) : store.state.float
    if (outgoing) whiteboardFlushes.get(outgoing.id)?.()
    const { workspace, area, key } = target()
    if (before && !area && store.state.float) whiteboardFlushes.get(store.state.float.id)?.()
    if (area) {
      // 呈现出来的面板跟呈现区所在格子的联动组走（沿用 inheritedLink）。
      const linked = { ...widget, ...inheritedLink(store.state.workspace, workspace.id, area.id) }
      const next = presentInto(store.state.workspace, workspace.id, linked)
      if (!next) return fail(t`呈现区的标签满了：先钉住（锁定）或关掉几个`)
      deps.update(() => next)
      widget = linked
    } else {
      store.setState((current) => ({ ...current, float: widget }))
    }
    if (options.history !== false) setTrail(key, pushTrail(store.state.trails[key] ?? EMPTY_TRAIL, what))
    const session = options.session
    if (session) {
      const record: PresentRecord = { what, at: stamp(), session }
      store.setState((current) => ({
        ...current,
        presentLog: [
          record,
          ...current.presentLog.filter((item) => item.session !== session || !sameShown(item.what, what)),
        ].slice(0, MAX_PRESENT_LOG),
      }))
    }
    if (what.kind === 'whiteboard') touchBoard(what.boardId)
    return { ok: true, id: widget.id }
  }

  const touchBoard = (id: string) => {
    const prefs = deps.freshPrefs()
    if (prefs.whiteboardRecents[0] === id) return
    deps.commitPrefs({ ...prefs, whiteboardRecents: touchRecent(prefs.whiteboardRecents, id) })
  }

  /** 这个呈现位上现在有没有面板（后退要不要「重新打开」靠它）。 */
  const slotOpen = (): boolean => {
    const { area } = target()
    return area ? presentedWidget(area) !== undefined : store.state.float !== null
  }

  const step = (direction: -1 | 1): ActionResult => {
    const { key } = target()
    const trail = store.state.trails[key] ?? EMPTY_TRAIL
    const stepped = stepTrail(trail, direction, slotOpen())
    if (!stepped) return fail(direction === -1 ? t`没有更早的呈现了` : t`没有更晚的呈现了`)
    const shown = present(stepped.show, { history: false })
    if (shown.ok) setTrail(target().key, stepped.trail)
    return shown
  }

  /** 钉住（锁定）：格子退出呈现区，浮窗里的面板则放进工作区。 */
  const pin = (widgetId: string): ActionResult => {
    const { workspace } = target()
    const float = store.state.float
    if (float?.id === widgetId) {
      const { presented: _presented, ...widget } = float
      const paneId = workspace.layout.focusedPaneId
      if (!deps.placeBeside(workspace.id, paneId, widget)) return fail(t`放不下：格子与这个格子的标签都满了`)
      store.setState((current) => ({ ...current, float: null }))
      setTrail('float', { ...(store.state.trails.float ?? EMPTY_TRAIL), pinned: true })
      return { ok: true, id: widgetId }
    }
    const found = findWidget(store.state.workspace, widgetId)
    if (!found) return fail(t`面板不存在`)
    if (!found.widget.presented) return { ok: true }
    const { workspace: owner, pane } = found
    deps.update((current) => pinWidget(current, owner.id, pane.id, widgetId))
    const at = trailKey(owner.id, pane.id)
    setTrail(at, { ...(store.state.trails[at] ?? EMPTY_TRAIL), pinned: true })
    return { ok: true, id: widgetId }
  }

  const closeFloat = () => store.setState((current) => ({ ...current, float: null }))

  const setFloatRect = (rect: FloatRect) => {
    const prefs = deps.freshPrefs()
    deps.commitPrefs({ ...prefs, presentFloat: rect })
  }

  /** 现在呈现中的白板：呈现区里占着呈现位的，或浮窗里的。 */
  const presentedBoard = (): string | null => {
    const { area } = target()
    const widget = area ? presentedWidget(area) : (store.state.float ?? undefined)
    const id = widget?.kind === 'whiteboard' ? widget.config.settings.boardId : undefined
    return typeof id === 'string' && store.state.prefs.whiteboards.some((doc) => doc.id === id) ? id : null
  }

  // ---- 白板文档 ----

  const docContext = (by?: AgentWriter) => ({
    by: by?.agent ?? t`人`,
    at: stamp(),
    newId: () => `${shortId()}`,
    newProposalId: () => `pr-${shortId()}`,
  })

  /** 白板文档的修改入口（新建、改名、删）；删掉的文档从最近里去掉。 */
  const docAction = (action: WhiteboardDocAction, by?: AgentWriter): ActionResult & { list?: WhiteboardDocResult } => {
    const prefs = deps.freshPrefs()
    if (by && action.type !== 'create' && action.type !== 'board') return fail(t`Agent 不能改名或删除白板`)
    if (by && action.type === 'board' && action.op.op !== 'propose')
      return fail(t`Agent 只能提建议（propose），接受、拒绝和改画布只给人`)
    const result = applyWhiteboardDocAction(prefs.whiteboards, action, docContext(by))
    if (!result.ok) return fail(result.message)
    if (action.type === 'touch') {
      touchBoard(action.id)
      return { ok: true }
    }
    deps.commitPrefs({
      ...prefs,
      whiteboards: result.list,
      whiteboardRecents: prefs.whiteboardRecents.filter((id) => result.list.some((doc) => doc.id === id)),
    })
    const id = result.id ?? result.proposal
    return id ? { ok: true, id } : { ok: true }
  }

  const bind = (widgetId: string, boardId: string) => {
    const set = (widget: PanelInstance): PanelInstance => ({
      ...widget,
      config: { ...widget.config, settings: { ...widget.config.settings, boardId } },
    })
    if (store.state.float?.id === widgetId) store.setState((current) => ({ ...current, float: set(current.float!) }))
    else deps.update((current) => updateWidget(current, widgetId, set))
  }

  /**
   * 面板上的白板动作（panelAction 的 whiteboard）：改的是面板看的那份文档（设置 boardId）。面板还没有文档时，
   * 第一次要存东西才新建一份并接上（空的画布读档不会凭空造文档）。Agent 只能 propose。
   * 人在呈现出来的白板上动手编辑（画一笔、接受建议）就钉住它：呈现位是给「看」的，动了手就是在用了。
   */
  const whiteboardAction = (
    widgetId: string,
    action: Extract<PanelAction, { type: 'whiteboard' }>,
    by: AgentWriter | undefined,
  ): ActionResult => {
    const widget =
      store.state.float?.id === widgetId ? store.state.float : findWidget(store.state.workspace, widgetId)?.widget
    if (!widget) return fail(t`面板不存在`)
    if (widget.kind !== 'whiteboard') return fail(t`只有研究白板能收白板动作`)
    // 模型输出只能是建议：Agent 不能直接改画布，也不能自己接受或拒绝（exec 能交任何面板动作，所以在这里拦）。
    if (by && action.op !== 'propose') return fail(t`Agent 只能提建议（propose），接受、拒绝和改画布只给人`)
    const bound = action.board ?? widget.config.settings.boardId
    const prefs = deps.freshPrefs()
    let doc = prefs.whiteboards.find((item) => item.id === bound)
    if (action.op === 'set') {
      const next = Array.isArray(action.elements)
        ? action.elements.filter((element) => element?.isDeleted !== true)
        : null
      // 画布一加载就会回报一次没改的内容：不当成编辑（不造空文档、不改时间、不钉住）。
      if (next && JSON.stringify(next) === JSON.stringify(doc?.board.elements ?? [])) return { ok: true }
    }
    if (!doc && action.board !== undefined) return fail(t`没有这份白板`)
    if (!doc) {
      const created = docAction({ type: 'create' }, by)
      if (!created.ok || !created.id) return created
      bind(widgetId, created.id)
      doc = deps.freshPrefs().whiteboards.find((item) => item.id === created.id)
    }
    const { type: _type, board: _board, ...op } = action
    const result = docAction({ type: 'board', id: doc!.id, op: op as WhiteboardOp }, by)
    if (result.ok && !by && action.op !== 'propose' && widget.presented) pin(widgetId)
    return result
  }

  return {
    present,
    step,
    pin,
    closeFloat,
    setFloatRect,
    presentedBoard,
    docAction,
    whiteboardAction,
    registerWhiteboardFlush(widgetId: string, flush: () => void) {
      whiteboardFlushes.set(widgetId, flush)
      return () => {
        if (whiteboardFlushes.get(widgetId) === flush) whiteboardFlushes.delete(widgetId)
      }
    },
    setArea: (workspaceId: string, paneId: string, on: boolean) =>
      deps.update((current) => setPresentArea(current, workspaceId, paneId, on)),
    touchBoard,
    bind,
  }
}

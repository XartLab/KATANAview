import { DEFAULT_GROUP_QUOTES, type GroupQuoteMap, type Workspace } from '@/lib/workspace-model'
import { buildL0Snapshot, type L0SnapshotInput } from './l0-snapshot'
import type { L0State } from './l0-schema'
import {
  applyPanelOpen, applyPanelClose, applyPanelActivate, applyPanelMove,
  applyPanelSplit, applyPanelConfigure, applyPanelSetGroup, applyPanelPinSymbol,
} from './verbs/panel-state'

type PanelChange =
  | { verb: 'open'; input: { containerId: string; panelType: string } }
  | { verb: 'close' | 'split'; input: { instanceId: string } }
  | { verb: 'activate'; input: { containerId: string; instanceId: string } }
  | { verb: 'move'; input: { instanceId: string; targetContainerId: string } }
  | { verb: 'configure'; input: { instanceId: string; config: Record<string, unknown> } }
  | { verb: 'setGroup'; input: { instanceId: string; linkGroup: Workspace['panels'][number]['group'] } }
  | { verb: 'pinSymbol'; input: { instanceId: string; instrumentCode: string } }

type PanelWorkspace = Pick<Workspace, 'panels' | 'containers' | 'layout'>

/**
 * 既有 GUI API 只持有当前工作区面板切片，将它封装为单工作区 L0。
 * 封装的身份、行情和锁不反向写回，也不参与 A/C 组或交易动作。
 */
function buildPanelSnapshot(workspace: PanelWorkspace, panelMeta: L0SnapshotInput['panelMeta'], groupQuotes?: GroupQuoteMap): L0State {
  const local: Workspace = {
    id: 'panel-slice', name: 'panel-slice', theme: 'dark', filters: {}, groupQuotes: DEFAULT_GROUP_QUOTES,
    ...workspace, ...(groupQuotes ? { groupQuotes } : {}),
  }
  return buildL0Snapshot({
    workspaces: [local], activeWorkspaceId: local.id, capturedAt: 0,
    feedStatus: { mode: 'FIXTURE PLAYBACK', protocol: 'kd-protocol v0', seq: 0, clock: 0, quality: 'FIXTURE', replay: false, playing: false },
    replayState: null, tradingLock: { locked: true, mode: 'PAPER' },
    panelMeta,
  })
}

/** 仅回写 B 组拥有的字段；保留工作区元数据及既有 RGL item 的 GUI 专有约束。 */
export function projectBack<W extends PanelWorkspace>(workspace: W, state: L0State): W {
  const next = state.workspaces.find((entry) => entry.id === state.activeWorkspaceId)
  if (!next) throw new Error(`Workspace not found: ${state.activeWorkspaceId}`)
  const oldPanels = new Map(workspace.panels.map((panel) => [panel.id, panel]))
  const oldLayout = new Map(workspace.layout.map((item) => [item.i, item]))
  return {
    ...workspace,
    panels: next.panelInstances.map((panel) => ({
      ...oldPanels.get(panel.id),
      id: panel.id, type: panel.panelType, containerId: panel.containerId,
      group: panel.linkGroup, config: { ...panel.settings },
    })),
    containers: next.containers.map((container) => ({ ...container, memberIds: [...container.memberIds] })),
    // B 组只增加/移除 layout item，既有坐标（含 Infinity）和 RGL 约束原样保留。
    layout: next.layout?.map((item) => oldLayout.get(item.i) ?? { ...item }) ?? workspace.layout,
  }
}

/** GUI 切片边界：一次手势只分派一次既有纯动词，不在组件层维护 L0 结构。 */
export function applyPanelChange<W extends PanelWorkspace>(workspace: W, change: PanelChange, panelMeta: L0SnapshotInput['panelMeta'], groupQuotes?: GroupQuoteMap): W {
  const state = buildPanelSnapshot(workspace, panelMeta, groupQuotes)
  let next: L0State
  switch (change.verb) {
    case 'open':
      next = applyPanelOpen(state, { ...change.input, workspaceId: state.activeWorkspaceId })
      break
    case 'close':
      next = applyPanelClose(state, change.input)
      break
    case 'activate':
      next = applyPanelActivate(state, change.input)
      break
    case 'move':
      next = applyPanelMove(state, change.input)
      break
    case 'split':
      next = applyPanelSplit(state, change.input)
      break
    case 'configure':
      next = applyPanelConfigure(state, change.input)
      break
    case 'setGroup':
      next = applyPanelSetGroup(state, change.input)
      break
    case 'pinSymbol':
      next = applyPanelPinSymbol(state, change.input)
      break
  }
  return projectBack(workspace, next)
}

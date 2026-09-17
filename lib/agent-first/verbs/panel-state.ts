import type { InstanceInput, OpenInput, ActivateInput, MoveInput, ConfigureInput, GroupInput, PinInput } from './contracts'
import type { ContainerState } from '@/lib/workspace-model'
import type { L0State } from '../l0-schema'
import { precondition } from './precondition'
import {
  allocateId, occupiedIds, panelFor, panelSpec,
  replacePanel, replaceWorkspace, resolveInstrument, workspaceFor, type L0Workspace,
} from './state'

function containerFor(workspace: L0Workspace, id: string, verb: string): ContainerState {
  const container = workspace.containers.find((entry) => entry.id === id)
  precondition(container, verb, `Container not found in workspace: ${id}`)
  return container
}

/** 关闭选相邻 tab；移动/拆分选首个剩余 tab，与 GUI 两种回收语义分别一致。 */
function detach(workspace: L0Workspace, container: ContainerState, instanceId: string, adjacent: boolean): L0Workspace {
  const memberIds = container.memberIds.filter((id) => id !== instanceId)
  if (!memberIds.length) {
    return {
      ...workspace,
      containers: workspace.containers.filter((entry) => entry.id !== container.id),
      ...(workspace.layout === undefined ? {} : { layout: workspace.layout.filter((item) => item.i !== container.id) }),
    }
  }
  const index = adjacent ? Math.min(container.memberIds.indexOf(instanceId), memberIds.length - 1) : 0
  const activeId = container.activeId === instanceId ? memberIds[index] : container.activeId
  return { ...workspace, containers: workspace.containers.map((entry) => entry.id === container.id ? { ...entry, memberIds, activeId } : entry) }
}

export function applyPanelOpen(state: L0State, input: OpenInput): L0State {
  const verb = 'panel.open'
  const workspace = workspaceFor(state, input.workspaceId, verb)
  const container = containerFor(workspace, input.containerId, verb)
  const spec = panelSpec(input.panelType, verb)
  precondition(spec.multiInstance || !workspace.panelInstances.some((panel) => panel.panelType === input.panelType), verb, `Singleton panel already exists: ${input.panelType}`)
  const id = allocateId(occupiedIds(state), input.panelType)
  return replaceWorkspace(state, {
    ...workspace,
    panelInstances: [...workspace.panelInstances, {
      id, panelType: input.panelType, containerId: container.id, linkGroup: 'A', pinnedInstrument: null, settings: {},
      mode: spec.meta.lane.mode, tier: spec.meta.lane.tier, transport: spec.meta.lane.transport,
    }],
    containers: workspace.containers.map((entry) => entry.id === container.id ? { ...entry, memberIds: [...entry.memberIds, id], activeId: id } : entry),
  })
}

export function applyPanelClose(state: L0State, input: InstanceInput): L0State {
  const { workspace, panel } = panelFor(state, input.instanceId, 'panel.close')
  const container = workspace.containers.find((entry) => entry.id === panel.containerId)
  const next = container ? detach(workspace, container, panel.id, true) : workspace
  return replaceWorkspace(state, { ...next, panelInstances: workspace.panelInstances.filter((entry) => entry.id !== panel.id) })
}

export function applyPanelActivate(state: L0State, input: ActivateInput): L0State {
  const { workspace, panel } = panelFor(state, input.instanceId, 'panel.activate')
  const container = containerFor(workspace, input.containerId, 'panel.activate')
  precondition(panel.containerId === container.id && container.memberIds.includes(panel.id), 'panel.activate', 'Panel does not belong to container')
  return replaceWorkspace(state, { ...workspace, containers: workspace.containers.map((entry) => entry.id === container.id ? { ...entry, activeId: panel.id } : entry) })
}

export function applyPanelMove(state: L0State, input: MoveInput): L0State {
  const { workspace, panel } = panelFor(state, input.instanceId, 'panel.move')
  const target = containerFor(workspace, input.targetContainerId, 'panel.move')
  precondition(panel.containerId !== target.id, 'panel.move', 'Source and target containers must differ')
  const source = containerFor(workspace, panel.containerId, 'panel.move')
  const next = detach(workspace, source, panel.id, false)
  return replaceWorkspace(state, {
    ...next,
    panelInstances: next.panelInstances.map((entry) => entry.id === panel.id ? { ...entry, containerId: target.id } : entry),
    containers: next.containers.map((entry) => entry.id === target.id ? { ...entry, memberIds: [...entry.memberIds, panel.id], activeId: panel.id } : entry),
  })
}

export function applyPanelSplit(state: L0State, input: InstanceInput): L0State {
  const { workspace, panel } = panelFor(state, input.instanceId, 'panel.split')
  const source = containerFor(workspace, panel.containerId, 'panel.split')
  precondition(source.memberIds.length > 1, 'panel.split', 'Cannot split a single-member container')
  const { meta } = panelSpec(panel.panelType, 'panel.split')
  const id = allocateId(occupiedIds(state), 'ct')
  const next = detach(workspace, source, panel.id, false)
  const layout = next.layout ?? []
  // RGL seedLayoutItem 的 y: Infinity 表示追加到底部，持久化时落成有限坐标。
  const y = layout.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0)
  return replaceWorkspace(state, {
    ...next,
    panelInstances: next.panelInstances.map((entry) => entry.id === panel.id ? { ...entry, containerId: id } : entry),
    containers: [...next.containers, { id, memberIds: [panel.id], activeId: panel.id }],
    layout: [...layout, { i: id, x: 0, y, w: meta.w, h: meta.h, minW: meta.minW, minH: meta.minH }],
  })
}

function assertSettings(value: unknown): asserts value is Record<string, unknown> {
  precondition(value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null),
  'panel.configure', 'Config must be a plain object')
}

export function applyPanelConfigure(state: L0State, input: ConfigureInput): L0State {
  const { workspace, panel } = panelFor(state, input.instanceId, 'panel.configure')
  assertSettings(input.config)
  // 字段级 settings schema 尚在组件层；本单仅按裁定浅合并，不跨层读取组件。
  return replacePanel(state, workspace, { ...panel, settings: { ...panel.settings, ...input.config } })
}

export function applyPanelSetGroup(state: L0State, input: GroupInput): L0State {
  const { workspace, panel } = panelFor(state, input.instanceId, 'panel.setGroup')
  precondition(panelSpec(panel.panelType, 'panel.setGroup').quoteBound, 'panel.setGroup', 'Panel type is not quoteBound')
  if (panel.linkGroup === input.linkGroup) return state
  const pinnedInstrument = input.linkGroup === null && panel.linkGroup !== null ? workspace.groupQuotes[panel.linkGroup] : null
  return replacePanel(state, workspace, {
    ...panel, linkGroup: input.linkGroup, pinnedInstrument,
    settings: pinnedInstrument ? { ...panel.settings, symbol: pinnedInstrument.code } : panel.settings,
  })
}

export function applyPanelPinSymbol(state: L0State, input: PinInput): L0State {
  const { workspace, panel } = panelFor(state, input.instanceId, 'panel.pinSymbol')
  precondition(panel.linkGroup === null, 'panel.pinSymbol', 'Panel must be independent')
  const pinnedInstrument = resolveInstrument(input.instrumentCode, 'panel.pinSymbol')
  return replacePanel(state, workspace, { ...panel, pinnedInstrument, settings: { ...panel.settings, symbol: pinnedInstrument.code } })
}

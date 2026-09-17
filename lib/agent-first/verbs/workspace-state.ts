import type { WorkspaceInput, CreateInput, TemplateInput } from './contracts'
import { DEFAULT_GROUP_QUOTES, type ContainerState } from '@/lib/workspace-model'
import { cloneWorkspaceTemplate, WORKSPACE_TEMPLATES, BLANK_TEMPLATE, type WorkspaceTemplate } from '@/lib/workspace-template-catalog'
import type { L0State } from '../l0-schema'
import { precondition } from './precondition'
import {
  allocateId, occupiedIds, panelSpec, instrumentFromCode,
  replaceWorkspace, workspaceFor, type L0Workspace,
} from './state'

function templateFor(id: string, verb: string): WorkspaceTemplate {
  const template = id === BLANK_TEMPLATE.id ? BLANK_TEMPLATE : WORKSPACE_TEMPLATES.find((entry) => entry.id === id)
  precondition(template, verb, `Template not found: ${id}`)
  return cloneWorkspaceTemplate(template)
}

function applyTemplate(state: L0State, workspace: L0Workspace, template: WorkspaceTemplate): L0Workspace {
  const occupied = occupiedIds(state)
  const panelIds = new Map(template.panels.map((panel) => [panel.id, allocateId(occupied, panel.type)]))
  const containerIds = new Map<string, string>()
  const implicit = new Map<string, ContainerState>()
  for (const panel of template.panels) {
    if (!containerIds.has(panel.containerId)) containerIds.set(panel.containerId, allocateId(occupied, 'ct'))
    const container = implicit.get(panel.containerId)
    if (container) container.memberIds.push(panel.id)
    else implicit.set(panel.containerId, { id: panel.containerId, memberIds: [panel.id], activeId: panel.id })
  }
  const containers = (template.containers ?? [...implicit.values()]).map((container) => ({
    id: containerIds.get(container.id)!,
    memberIds: container.memberIds.map((id) => panelIds.get(id)!),
    activeId: panelIds.get(container.activeId)!,
  }))
  const panelInstances = template.panels.map((panel) => {
    const { meta } = panelSpec(panel.type, 'workspace.applyTemplate')
    return {
      id: panelIds.get(panel.id)!, panelType: panel.type, containerId: containerIds.get(panel.containerId)!,
      linkGroup: panel.group, settings: panel.config,
      pinnedInstrument: panel.group === null && typeof panel.config.symbol === 'string' && panel.config.symbol
        ? instrumentFromCode(panel.config.symbol) : null,
      mode: meta.lane.mode, tier: meta.lane.tier, transport: meta.lane.transport,
    }
  })
  const layout = template.layout.map(({ i, x, y, w, h, minW, minH }) => {
    const members = template.panels.filter((panel) => panel.containerId === i)
    return {
      i: containerIds.get(i)!, x, y, w, h,
      minW: minW ?? Math.max(...members.map((panel) => panelSpec(panel.type, 'workspace.applyTemplate').meta.minW)),
      minH: minH ?? Math.max(...members.map((panel) => panelSpec(panel.type, 'workspace.applyTemplate').meta.minH)),
    }
  })
  return { ...workspace, templateId: template.id, universe: template.universe, panelInstances, containers, layout }
}

export function applyWorkspaceSwitch(state: L0State, input: WorkspaceInput): L0State {
  workspaceFor(state, input.workspaceId, 'workspace.switch')
  return { ...state, activeWorkspaceId: input.workspaceId }
}

export function applyWorkspaceCreate(state: L0State, input: CreateInput): L0State {
  precondition(input.name.trim(), 'workspace.create', 'Name must not be empty')
  const template = input.templateId === undefined ? undefined : templateFor(input.templateId, 'workspace.create')
  const id = allocateId(occupiedIds(state), 'ws')
  let workspace: L0Workspace = {
    id, name: input.name, universe: 'all', panelInstances: [], containers: [], layout: [],
    groupQuotes: {
      A: { code: DEFAULT_GROUP_QUOTES.A, venue: 'unknown' },
      B: { code: DEFAULT_GROUP_QUOTES.B, venue: 'unknown' },
      C: { code: DEFAULT_GROUP_QUOTES.C, venue: 'unknown' },
      D: { code: DEFAULT_GROUP_QUOTES.D, venue: 'unknown' },
    },
  }
  if (template) workspace = applyTemplate(state, workspace, template)
  return { ...state, activeWorkspaceId: id, workspaces: [...state.workspaces, workspace] }
}

export function applyWorkspaceTemplate(state: L0State, input: TemplateInput): L0State {
  const workspace = workspaceFor(state, input.workspaceId, 'workspace.applyTemplate')
  return replaceWorkspace(state, applyTemplate(state, workspace, templateFor(input.templateId, 'workspace.applyTemplate')))
}

export function applyWorkspaceClose(state: L0State, input: WorkspaceInput): L0State {
  const workspace = workspaceFor(state, input.workspaceId, 'workspace.close')
  precondition(state.workspaces.length > 1, 'workspace.close', 'Cannot close the only workspace')
  const index = state.workspaces.indexOf(workspace)
  const workspaces = state.workspaces.filter((entry) => entry.id !== workspace.id)
  const neighbor = workspaces[Math.max(0, index - 1)] ?? workspaces[0]
  // removeWorkspaceLayouts 属于浏览器投影，由 W3-c 清理 localStorage。
  return { ...state, workspaces, activeWorkspaceId: state.activeWorkspaceId === workspace.id ? neighbor.id : state.activeWorkspaceId }
}

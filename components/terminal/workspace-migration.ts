// v1 → v2 存档迁移：纯函数，无 I/O（localStorage 读写留在 terminal.tsx）。
// v1 形状：Workspace.panels 是 `{ id, type }[]`（无 containerId/group/config），无 containers 字段。
// v2 形状：每个 legacy 面板原地变成一个单 tab 容器，group 默认 'A'，config 默认 {}——无损迁移，
// 不丢失任何 layout 坐标 / 面板可见性信息（旧 layout 的 `i` 就是旧面板 id，迁移后原样复用为容器 id）。

import type { Layout } from 'react-grid-layout/legacy'
import type { PanelInstance, PanelType } from './panel-registry'
import type { ContainerState } from './panel-container-state'

/** v1 存档里的面板实例形状（迁移前，无 containerId/group/config） */
export type LegacyPanelInstanceV1 = { id: string; type: PanelType }

export type LegacyWorkspaceV1 = {
  id: string
  name: string
  panels: LegacyPanelInstanceV1[]
  layout: Layout
  universe?: import('@/lib/market-data').MarketUniverse
  caseId?: string
}

export type MigratedWorkspaceV2 = {
  id: string
  name: string
  panels: PanelInstance[]
  containers: ContainerState[]
  layout: Layout
  universe?: import('@/lib/market-data').MarketUniverse
  caseId?: string
}

/**
 * 单个 v1 工作区 → v2：每个 legacy 面板原地变成一个单 tab 容器。
 * 容器 id 复用旧面板 id 本身（不是新生成的 `ct-*`）——这样 v1 存档里的 layout（键 = 旧面板 id）
 * 不需要重写任何 `i` 字段就能直接当 v2 layout 使用，做到真正"无损"（坐标 1:1 保留）。
 */
export function migrateWorkspaceV1ToV2(legacy: LegacyWorkspaceV1): MigratedWorkspaceV2 {
  const panels: PanelInstance[] = legacy.panels.map((p) => ({
    id: p.id,
    type: p.type,
    containerId: p.id, // 容器 id = 旧面板 id，layout 坐标原样复用
    group: 'A',
    config: {},
  }))
  const containers: ContainerState[] = legacy.panels.map((p) => ({
    id: p.id,
    memberIds: [p.id],
    activeId: p.id,
  }))

  return {
    id: legacy.id,
    name: legacy.name,
    panels,
    containers,
    layout: legacy.layout,
    universe: legacy.universe,
    caseId: legacy.caseId,
  }
}

export function migrateWorkspacesV1ToV2(legacy: LegacyWorkspaceV1[]): MigratedWorkspaceV2[] {
  return legacy.map(migrateWorkspaceV1ToV2)
}

/** 判定一个已解析的存档 payload 是否是 v1 形状（面板缺 containerId 字段即视为 v1） */
export function isLegacyV1Shape(workspaces: unknown): workspaces is LegacyWorkspaceV1[] {
  if (!Array.isArray(workspaces) || workspaces.length === 0) return false
  const first = workspaces[0] as { panels?: unknown[] } | undefined
  if (!first || !Array.isArray(first.panels)) return true // 空 panels 数组也当 v1 处理（迁移是恒等操作）
  if (first.panels.length === 0) return true
  const firstPanel = first.panels[0] as Record<string, unknown>
  return !('containerId' in firstPanel)
}

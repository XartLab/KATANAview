// v1 → v2 存档迁移：纯函数，无 I/O（localStorage 读写留在 terminal.tsx）。
// v1 形状：Workspace.panels 是 `{ id, type }[]`（无 containerId/group/config），无 containers 字段。
// v2 形状：每个 legacy 面板原地变成一个单 tab 容器，group 默认 'A'，config 默认 {}——无损迁移，
// 不丢失任何 layout 坐标 / 面板可见性信息（旧 layout 的 `i` 就是旧面板 id，迁移后原样复用为容器 id）。

import type { Layout } from 'react-grid-layout/legacy'
import type { PanelInstance, PanelType } from './panel-registry'
import type { ContainerState } from './panel-container-state'
import { defaultGroupQuotes, type GroupQuoteMap } from './link-groups'
import type {
  WorkspaceTemplateFilters,
  WorkspaceTemplateTheme,
} from '@/lib/workspace-template-catalog'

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

const VALID_GROUPS = new Set(['A', 'B', 'C', 'D'])

/**
 * 联动组字段防御性归一化（issue #7）：读 v2 存档时（本片之前存的档已经有 containerId，
 * 不会走 v1→v2 迁移那条路径，isLegacyV1Shape 判它是 v2）用来兜底两类"读档不炸"场景：
 *   1. panel.group 缺失或不是 'A'|'B'|'C'|'D'|null 之一（脏数据/未来字段被外部脚本改坏）→ 视为独立(null)，
 *      不是"当它是主组 A"，语义上"没有明确归属信息"更接近"独立"而不是"默认最强连接"。
 *   2. workspace.groupQuotes 缺失（issue #7 之前的 v2 存档就是这样：那时候还没有这个字段）→
 *      用 fallbackSymbol 补齐四组默认值，保证下游 groupQuotes[group] 永远有值可读，不用到处判空。
 * 纯函数，不修改输入；对已经干净的存档是恒等操作（不会产生无意义的对象churn）。
 */
export function normalizeWorkspaceGroups<
  W extends { panels: Array<{ group?: unknown }>; groupQuotes?: GroupQuoteMap },
>(workspace: W, fallbackSymbol: string): W {
  let panelsChanged = false
  const nextPanels = workspace.panels.map((p) => {
    if (p.group === null || (typeof p.group === 'string' && VALID_GROUPS.has(p.group))) return p
    panelsChanged = true
    return { ...p, group: null }
  })

  const groupQuotesOk =
    workspace.groupQuotes != null &&
    (['A', 'B', 'C', 'D'] as const).every((g) => typeof workspace.groupQuotes?.[g] === 'string')

  if (!panelsChanged && groupQuotesOk) return workspace

  return {
    ...workspace,
    panels: (panelsChanged ? nextPanels : workspace.panels) as W['panels'],
    groupQuotes: groupQuotesOk ? workspace.groupQuotes : defaultGroupQuotes(fallbackSymbol),
  }
}

type StoredWorkspaceMetadata = {
  panels: Array<{ group?: unknown }>
  groupQuotes?: GroupQuoteMap
  theme?: unknown
  filters?: unknown
}

type NormalizedStoredWorkspace<W> = Omit<W, 'theme' | 'filters'> & {
  theme: WorkspaceTemplateTheme
  filters: WorkspaceTemplateFilters
}

const WORKSPACE_THEMES: Record<WorkspaceTemplateTheme, true> = {
  light: true,
  dark: true,
  tv: true,
}

/**
 * 统一旧存档的联动组与模板元数据；保留所有未知筛选键，不从名称或面板组合推断模板身份。
 */
/** 已退役的旧足迹图面板类型（lightweight-charts + lightweight-orderflow-charts 渲染器） */
export const RETIRED_FOOTPRINT_PANEL_TYPE = 'footprint'
/** 它的替代：packages/ofc 的订单流图引擎 */
export const FOOTPRINT_REPLACEMENT_PANEL_TYPE = 'orderflowchart'

/**
 * 旧足迹图面板 → 订单流图。
 *
 * 背景：`d9580a8` 把默认工作区里的 footprint 换成了 orderflowchart，但 `DEFAULT_PANELS`
 * 只在**没有存档**时生效（terminal.tsx 的水合 effect 优先读 `terminal-workspaces-v2`），
 * 所以任何已经用过终端的浏览器都还留在旧渲染器上。真机实测那个面板：
 * canvas 120 帧 / 6 秒 = 20Hz（kd-feed 只有 2Hz，10 倍冗余重绘）、
 * 状态徽章与时间轴 bbox 相交、簇内数字互相压字（footprint.tsx 写死 fontSize 10，
 * 无 LOD、无 measureText 宽度适配）、左缘数字被面板边切断。
 *
 * 迁移是**原地换类型**，不动 `id` / `containerId` / `group`，所以 layout 坐标与 tab 栈
 * 逐字保留；只有 `config` 被清空 —— 两个面板的设置键空间不同（足迹图那套键在订单流图里
 * 没有对应项），留着只会被下游 clamp 成默认值，不如显式清掉。
 *
 * 纯函数、幂等。调用方负责「只做一次」的标记（见 terminal.tsx 的 LS_FOOTPRINT_MIGRATED），
 * 这样用户之后自己再手动加回足迹图面板时不会被反复改掉。
 */
export function migrateFootprintPanels<W extends { panels: PanelInstance[] }>(
  workspace: W,
): { workspace: W; converted: number } {
  let converted = 0
  const panels = workspace.panels.map((panel) => {
    if (panel.type !== RETIRED_FOOTPRINT_PANEL_TYPE) return panel
    converted += 1
    return { ...panel, type: FOOTPRINT_REPLACEMENT_PANEL_TYPE as PanelType, config: {} }
  })
  return converted === 0 ? { workspace, converted } : { workspace: { ...workspace, panels }, converted }
}

export function normalizeStoredWorkspace<W extends StoredWorkspaceMetadata>(
  workspace: W,
  fallbackSymbol: string,
): NormalizedStoredWorkspace<W> {
  const normalized = normalizeWorkspaceGroups(workspace, fallbackSymbol)
  const theme =
    typeof normalized.theme === 'string' &&
    WORKSPACE_THEMES[normalized.theme as WorkspaceTemplateTheme] === true
      ? (normalized.theme as WorkspaceTemplateTheme)
      : 'dark'
  const filters =
    normalized.filters != null &&
    typeof normalized.filters === 'object' &&
    !Array.isArray(normalized.filters)
      ? (normalized.filters as WorkspaceTemplateFilters)
      : {}

  return { ...normalized, theme, filters }
}

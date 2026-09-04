// 纯函数状态层：工作区内 PanelInstance / PanelContainer 的全部转换。
// 不依赖 React，可独立 vitest 覆盖（issue #6 验收要求）。所有函数签名为
// `(workspace, ...args) => workspace`，不可变——总是返回新对象，不原地修改输入。
// 词汇见仓根 CONTEXT.md「面板清单 / 面板实例」；容器模型见 panel-container-state.ts。

import type { Layout, LayoutItem } from 'react-grid-layout'
import { PANEL_META, PANEL_SPECS, type PanelInstance, type PanelType } from './panel-registry'
import { newContainerId, newInstanceId, type ContainerState } from './panel-container-state'
import { changeInstanceGroup, pinIndependentSymbol, type GroupQuoteMap } from './link-groups'
import type { WorkspaceTemplateTheme } from '@/lib/workspace-template-catalog'

// 单例/多实例判定表：从 PANEL_SPECS 推导（模块加载时计算一次），供 addInstanceAsNewContainer 判断
// 是否走"已存在→只激活"的去重路径（issue #5 的 multiInstance 标志消费方）
const MULTI_INSTANCE_TYPES = new Set(PANEL_SPECS.filter((s) => s.multiInstance).map((s) => s.type))
function isMultiInstance(type: PanelType): boolean {
  return MULTI_INSTANCE_TYPES.has(type)
}

// Workspace 的最小结构性子集：转换函数只需要这四个字段，避免循环依赖 dashboard.tsx 的 Workspace 类型
export type TransitionableWorkspace = {
  panels: PanelInstance[]
  containers: ContainerState[]
  layout: Layout
}

/**
 * 更新当前工作区主题；未激活的工作区保持原对象和值，供持久化与切换继续独立保存。
 */
export function updateActiveWorkspaceTheme<W extends { id: string; theme: WorkspaceTemplateTheme }>(
  workspaces: readonly W[],
  activeId: string,
  theme: WorkspaceTemplateTheme,
): Array<Omit<W, 'theme'> & { theme: WorkspaceTemplateTheme }> {
  return workspaces.map((workspace) =>
    workspace.id === activeId ? { ...workspace, theme } : workspace,
  )
}

function seedLayoutItem(containerId: string, type: PanelType): LayoutItem {
  const meta = PANEL_META[type]
  return { i: containerId, x: 0, y: Infinity, w: meta.w, h: meta.h, minW: meta.minW, minH: meta.minH }
}

/**
 * 新增一个面板实例，落成独立新容器（单 tab）。
 * multiInstance:true → 总是追加新实例（新 id）；multiInstance:false → 若已存在同类型实例，
 * 不新增，只把其所在容器置为激活 tab（沿用旧 addPanel 的"已存在→提示"语义，调用方按返回值判断是否已存在）。
 */
export function addInstanceAsNewContainer<W extends TransitionableWorkspace>(
  ws: W,
  type: PanelType,
  group: PanelInstance['group'] = 'A',
): { workspace: W; created: boolean; instanceId: string } {
  const spec = PANEL_META[type]
  if (!spec) return { workspace: ws, created: false, instanceId: '' }

  if (!isMultiInstance(type)) {
    const existing = ws.panels.find((p) => p.type === type)
    if (existing) {
      // 已存在：激活其所在容器的这个 tab（幂等，不产生新实例/新容器）
      const nextContainers = ws.containers.map((c) =>
        c.id === existing.containerId ? { ...c, activeId: existing.id } : c,
      )
      return { workspace: { ...ws, containers: nextContainers }, created: false, instanceId: existing.id }
    }
  }

  const instanceId = newInstanceId(type)
  const containerId = newContainerId()
  const instance: PanelInstance = { id: instanceId, type, containerId, group, config: {} }
  const container: ContainerState = { id: containerId, memberIds: [instanceId], activeId: instanceId }
  const nextLayout = [...ws.layout, seedLayoutItem(containerId, type)]

  return {
    workspace: {
      ...ws,
      panels: [...ws.panels, instance],
      containers: [...ws.containers, container],
      layout: nextLayout,
    },
    created: true,
    instanceId,
  }
}

/**
 * 单例面板显隐切换（沿用旧 togglePanel 语义）：已显示→整份关闭（含所在容器，若容器因此变空）；
 * 未显示→新增为独立容器。仅用于 multiInstance:false 的面板类型。
 */
export function toggleSingletonPanel<W extends TransitionableWorkspace>(
  ws: W,
  type: PanelType,
): { workspace: W; nowVisible: boolean } {
  const existing = ws.panels.find((p) => p.type === type)
  if (existing) {
    return { workspace: closeInstance(ws, existing.id), nowVisible: false }
  }
  const { workspace } = addInstanceAsNewContainer(ws, type)
  return { workspace, nowVisible: true }
}

/** 在已有容器内新增一个 tab（堆叠 PanelInstance），并将其设为激活 tab */
export function addInstanceAsTab<W extends TransitionableWorkspace>(
  ws: W,
  type: PanelType,
  containerId: string,
  group: PanelInstance['group'] = 'A',
): { workspace: W; instanceId: string } {
  const container = ws.containers.find((c) => c.id === containerId)
  if (!container) return { workspace: ws, instanceId: '' }

  const instanceId = newInstanceId(type)
  const instance: PanelInstance = { id: instanceId, type, containerId, group, config: {} }
  const nextContainers = ws.containers.map((c) =>
    c.id === containerId
      ? { ...c, memberIds: [...c.memberIds, instanceId], activeId: instanceId }
      : c,
  )

  return {
    workspace: { ...ws, panels: [...ws.panels, instance], containers: nextContainers },
    instanceId,
  }
}

/**
 * 关闭一个面板实例（tab）。收编规则：
 * - 若其所在容器只剩这一个成员 → 容器随之移除，layout 里对应 item 一并删除
 * - 否则 → 从 memberIds 摘除；若被关闭的正是 activeId，激活 tab 顺移到摘除位置的下一个（越界则取最后一个）
 */
export function closeInstance<W extends TransitionableWorkspace>(ws: W, instanceId: string): W {
  const instance = ws.panels.find((p) => p.id === instanceId)
  if (!instance) return ws

  const container = ws.containers.find((c) => c.id === instance.containerId)
  const nextPanels = ws.panels.filter((p) => p.id !== instanceId)

  if (!container) {
    return { ...ws, panels: nextPanels }
  }

  const idx = container.memberIds.indexOf(instanceId)
  const remainingMembers = container.memberIds.filter((id) => id !== instanceId)

  if (remainingMembers.length === 0) {
    // 容器收编：连带移除容器本身与 layout 里的对应 item
    return {
      ...ws,
      panels: nextPanels,
      containers: ws.containers.filter((c) => c.id !== container.id),
      layout: ws.layout.filter((l: LayoutItem) => l.i !== container.id),
    }
  }

  const nextActiveId =
    container.activeId === instanceId
      ? (remainingMembers[Math.min(idx, remainingMembers.length - 1)] ?? remainingMembers[0])
      : container.activeId

  return {
    ...ws,
    panels: nextPanels,
    containers: ws.containers.map((c) =>
      c.id === container.id ? { ...c, memberIds: remainingMembers, activeId: nextActiveId } : c,
    ),
  }
}

/** 设置某容器的激活 tab（纯 UI 状态切换，不改变成员构成） */
export function setActiveTab<W extends TransitionableWorkspace>(
  ws: W,
  containerId: string,
  instanceId: string,
): W {
  const container = ws.containers.find((c) => c.id === containerId)
  if (!container || !container.memberIds.includes(instanceId)) return ws
  return {
    ...ws,
    containers: ws.containers.map((c) => (c.id === containerId ? { ...c, activeId: instanceId } : c)),
  }
}

/**
 * 把一个面板实例从当前容器移到另一个已存在的容器（叠为其 tab 之一）。
 * 源容器按 closeInstance 的收编规则处理（可能因此被移除）；目标容器追加成员并激活之。
 */
export function moveInstanceToContainer<W extends TransitionableWorkspace>(
  ws: W,
  instanceId: string,
  targetContainerId: string,
): W {
  const instance = ws.panels.find((p) => p.id === instanceId)
  const targetContainer = ws.containers.find((c) => c.id === targetContainerId)
  if (!instance || !targetContainer) return ws
  if (instance.containerId === targetContainerId) return ws // 已在目标容器，无需移动

  const sourceContainerId = instance.containerId
  const sourceContainer = ws.containers.find((c) => c.id === sourceContainerId)
  const remainingSourceMembers = sourceContainer
    ? sourceContainer.memberIds.filter((id) => id !== instanceId)
    : []
  const sourceCollapses = sourceContainer != null && remainingSourceMembers.length === 0

  const nextPanels = ws.panels.map((p) =>
    p.id === instanceId ? { ...p, containerId: targetContainerId } : p,
  )

  const nextContainers = ws.containers
    .map((c) => {
      if (c.id === targetContainerId) {
        return { ...c, memberIds: [...c.memberIds, instanceId], activeId: instanceId }
      }
      if (sourceContainer && c.id === sourceContainerId) {
        const nextActiveId =
          c.activeId === instanceId
            ? (remainingSourceMembers[0] ?? c.activeId)
            : c.activeId
        return { ...c, memberIds: remainingSourceMembers, activeId: nextActiveId }
      }
      return c
    })
    .filter((c) => !(sourceCollapses && c.id === sourceContainerId))

  const nextLayout = sourceCollapses
    ? ws.layout.filter((l: LayoutItem) => l.i !== sourceContainerId)
    : ws.layout

  return { ...ws, panels: nextPanels, containers: nextContainers, layout: nextLayout }
}

/**
 * 把一个面板实例从当前容器拆出，落成一个新的独立容器（新 RGL item，追加在末尾，
 * 复用该面板类型的默认尺寸——拆出后是全新格子，没有"旧位置"可复用）。
 * 源容器按 closeInstance 收编规则处理。若源容器只有这一个成员，"拆出"等价于原地不变（已是独立容器）。
 */
export function splitInstanceToNewContainer<W extends TransitionableWorkspace>(
  ws: W,
  instanceId: string,
): W {
  const instance = ws.panels.find((p) => p.id === instanceId)
  if (!instance) return ws
  const sourceContainer = ws.containers.find((c) => c.id === instance.containerId)
  if (!sourceContainer) return ws
  if (sourceContainer.memberIds.length <= 1) return ws // 已是独立容器，拆出无意义

  const newContainer: ContainerState = {
    id: newContainerId(),
    memberIds: [instanceId],
    activeId: instanceId,
  }
  const remainingSourceMembers = sourceContainer.memberIds.filter((id) => id !== instanceId)
  const nextSourceActiveId =
    sourceContainer.activeId === instanceId
      ? (remainingSourceMembers[0] ?? sourceContainer.activeId)
      : sourceContainer.activeId

  const nextPanels = ws.panels.map((p) =>
    p.id === instanceId ? { ...p, containerId: newContainer.id } : p,
  )
  const nextContainers = [
    ...ws.containers.map((c) =>
      c.id === sourceContainer.id
        ? { ...c, memberIds: remainingSourceMembers, activeId: nextSourceActiveId }
        : c,
    ),
    newContainer,
  ]
  const nextLayout = [...ws.layout, seedLayoutItem(newContainer.id, instance.type)]

  return { ...ws, panels: nextPanels, containers: nextContainers, layout: nextLayout }
}

/**
 * 更新一个面板实例的 config（issue #19 设置抽屉消费）：整体替换该实例的 config 字段，
 * 随工作区持久化（PanelInstance.config 本身已在存档 schema 里，见 issue #6）。
 * 不存在的 instanceId 是安全 no-op（防御性，正常路径下调用方总是传当前渲染中的实例 id）。
 */
export function updateInstanceConfig<W extends TransitionableWorkspace>(
  ws: W,
  instanceId: string,
  config: Record<string, unknown>,
): W {
  const exists = ws.panels.some((p) => p.id === instanceId)
  if (!exists) return ws
  return {
    ...ws,
    panels: ws.panels.map((p) => (p.id === instanceId ? { ...p, config } : p)),
  }
}

/**
 * 面板头部组色点点击换组（issue #7）：委托给 link-groups.ts 的 changeInstanceGroup 处理单个实例，
 * 这里只负责在 panels 数组里定位并替换。groupQuotes 传入是为了"组→独立"那一刻能把即将失去的
 * 组品种冻结进面板自己的 config.symbol（见 changeInstanceGroup 注释），本函数不修改 groupQuotes 本身。
 */
export function changePanelGroup<W extends TransitionableWorkspace>(
  ws: W,
  instanceId: string,
  nextGroup: PanelInstance['group'],
  groupQuotes: GroupQuoteMap,
): W {
  const exists = ws.panels.some((p) => p.id === instanceId)
  if (!exists) return ws
  return {
    ...ws,
    panels: ws.panels.map((p) => (p.id === instanceId ? changeInstanceGroup(p, nextGroup, groupQuotes) : p)),
  }
}

/**
 * 独立面板头部点击换品种（issue #7）：只写该面板自己的 config.symbol，不碰任何组表。
 * 对非独立（group 非 null）面板调用是调用方逻辑错误，pinIndependentSymbol 内部已做防御性 no-op。
 */
export function pinPanelSymbol<W extends TransitionableWorkspace>(
  ws: W,
  instanceId: string,
  symbol: string,
): W {
  const exists = ws.panels.some((p) => p.id === instanceId)
  if (!exists) return ws
  return {
    ...ws,
    panels: ws.panels.map((p) => (p.id === instanceId ? pinIndependentSymbol(p, symbol) : p)),
  }
}

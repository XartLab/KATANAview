import type { Layout } from 'react-grid-layout/legacy'
import type { WorkspaceTemplateFamilyId, WorkspaceTemplateFilters, WorkspaceTemplateTheme } from '@/lib/workspace-templates'
export type NonNullLinkGroup = 'A' | 'B' | 'C' | 'D'
export type LinkGroup = NonNullLinkGroup | null
export type GroupQuoteMap = Record<NonNullLinkGroup, string>

export function defaultGroupQuotes(initialSymbol: string): GroupQuoteMap {
  return { A: initialSymbol, B: initialSymbol, C: initialSymbol, D: initialSymbol }
}

export const DEFAULT_GROUP_QUOTES: GroupQuoteMap = defaultGroupQuotes('AAPL')

export type PanelInstance<Type extends string = string> = {
  id: string
  type: Type
  containerId: string
  group: LinkGroup
  config: Record<string, unknown>
}

export type ContainerState = {
  /** 容器 id，同时也是该容器在 RGL layout 里的 i 键 */
  id: string
  /** 堆叠在此容器内的 PanelInstance id 列表，顺序即 tab 条从左到右的顺序 */
  memberIds: string[]
  /** 当前激活（渲染中）的 tab；必须是 memberIds 之一 */
  activeId: string
}

export type Workspace<Type extends string = string> = {
  id: string
  name: string
  panels: PanelInstance<Type>[]
  containers: ContainerState[]
  layout: Layout
  /** 创建来源；手工创建或旧存档可不绑定模板。 */
  templateId?: string
  templateFamily?: WorkspaceTemplateFamilyId
  /** 每个工作区独立持有主题与模板筛选条件，随工作区存档恢复。 */
  theme: WorkspaceTemplateTheme
  filters: WorkspaceTemplateFilters
  /** 市场宇宙：决定自选股面板 / 命令行代码搜索可见的标的范围；旧存档无此字段时按 'all' 处理 */
  universe?: import('@/lib/market-data').MarketUniverse
  /** 显式绑定的 MarketCase id。 */
  caseId?: string
  /** 每个工作区独立持有各联动组当前品种，随工作区存档恢复。 */
  groupQuotes?: GroupQuoteMap
}

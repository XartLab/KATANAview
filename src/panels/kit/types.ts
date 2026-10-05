import type { ComponentType, ReactNode } from 'react'
import type { MarketScope, PanelKind } from '../catalog'

// 面板契约：每个面板只声明 schema（设置 / 列 / 工具条）和自己的主体；
// 设置对话框、模板九动作、列与工具条定制、右键菜单、空态和 Agent 接口都由 kit 统一提供。

export type SettingValue = string | number | boolean | string[]
export type Settings = Record<string, SettingValue>

type FieldBase = { key: string; label: string; tab: string; tip?: string }
export type FieldSpec =
  | FieldBase & { type: 'bool'; default: boolean }
  | FieldBase & { type: 'number'; default: number; min?: number; max?: number; step?: number; unit?: string }
  | FieldBase & { type: 'enum'; default: string; options: readonly (readonly [string, string])[] }
  | FieldBase & { type: 'multi'; default: string[]; options: readonly (readonly [string, string])[] }
  | FieldBase & { type: 'text'; default: string; maxLength?: number }
  | FieldBase & { type: 'color'; default: string }

export type ColumnSpec = { id: string; label: string; width: number; align?: 'left' | 'right'; fixed?: boolean; visible?: boolean }
export type ColumnState = { id: string; visible: boolean; width: number }
export type ToolbarState = { hidden: string[]; order: string[] }

/** 存进工作区的面板配置：设置只存与默认值不同的项。 */
export type PanelConfig = { settings: Settings; columns: ColumnState[]; toolbar: ToolbarState; template: string | null }
export type TemplateSnapshot = Omit<PanelConfig, 'template'>

export type LinkGroup = 'A' | 'B' | 'C' | 'D'

export type PanelInstance = {
  id: string
  kind: PanelKind
  title?: string
  symbol: string | null
  group: LinkGroup | null
  config: PanelConfig
}

/** UI 与 Agent 共用的唯一修改通道。 */
export type PanelAction =
  | { type: 'set'; key: string; value: SettingValue }
  | { type: 'rename'; title: string }
  | { type: 'symbol'; symbol: string | null }
  | { type: 'group'; group: LinkGroup | null }
  | { type: 'column'; id: string; visible?: boolean; width?: number }
  | { type: 'moveColumn'; id: string; to: number }
  | { type: 'tool'; id: string; hidden: boolean }
  | { type: 'moveTool'; id: string; to: number }
  | { type: 'showAllTools' }
  | { type: 'template'; op: 'load' | 'save' | 'add' | 'delete' | 'rename' | 'default' | 'reset' | 'import'; name?: string; newName?: string; json?: string }

export type ActionResult = { ok: true; message?: string } | { ok: false; message: string }

export type PanelContext = {
  instance: PanelInstance
  spec: PanelSpec
  /** 默认值与覆盖项合并后的完整设置。 */
  settings: Settings
  market: MarketScope
  dispatch: (action: PanelAction) => ActionResult
  openSettings: (tab?: string) => void
  openDialog: (dialog: ShellDialog) => void
}

/** 面板向外壳请求的对话框：连接、品种、未实装功能说明。 */
export type ShellDialog = { type: 'connections' } | { type: 'instruments'; widgetId?: string } | { type: 'unbuilt'; name: string; reference: string }

export type PanelStatus = 'unbuilt' | 'no-symbol' | 'disconnected' | 'empty' | 'loading' | 'ready'

export type MenuEntry =
  | { type: 'item'; label: string; onSelect: () => void; disabled?: boolean; checked?: boolean; hint?: string }
  | { type: 'submenu'; label: string; entries: MenuEntry[] }
  | { type: 'separator' }

export type ToolSpec = {
  id: string
  label: string
  side: 'left' | 'right'
  /** 不可隐藏（品种、联动组这类定位元素）。 */
  keep?: boolean
  /** 工具条上的样子。 */
  render: (ctx: PanelContext) => ReactNode
  /** 放不下时进 ⋮ 菜单的样子。 */
  menu: (ctx: PanelContext) => MenuEntry
}

export type PanelSpec = {
  kind: PanelKind
  tabs: readonly (readonly [string, string])[]
  fields: readonly FieldSpec[]
  columns?: readonly ColumnSpec[]
  tools?: readonly ToolSpec[]
  Body: ComponentType<{ ctx: PanelContext }>
  /** 当前状态（给 Agent 的 describe 用）；省略时视为未连接。 */
  status?: (instance: PanelInstance) => PanelStatus
}

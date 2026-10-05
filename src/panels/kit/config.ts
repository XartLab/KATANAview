import type { ColumnSpec, ColumnState, FieldSpec, Layer, PanelConfig, PanelSpec, SettingValue, Settings, TemplateSnapshot, ToolbarState } from './types'

// 设置模型（移植自原型 kcore.js 的 KSet：schema → coerce → 只存覆盖项）。纯函数，UI 与 Agent 共用。

const MIN_COLUMN_WIDTH = 24
const MAX_COLUMN_WIDTH = 480

export function emptyConfig(): PanelConfig {
  return { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null }
}

/** 把任意输入转成字段合法值；不合法返回 undefined。字符串输入兼容命令行写法（on/off、true/false）。 */
export function coerce(field: FieldSpec, value: unknown): SettingValue | undefined {
  switch (field.type) {
    case 'bool':
      if (typeof value === 'boolean') return value
      if (value === 'true' || value === 'on' || value === '1' || value === 1) return true
      if (value === 'false' || value === 'off' || value === '0' || value === 0) return false
      return undefined
    case 'number': {
      const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
      if (!Number.isFinite(number)) return undefined
      return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, number))
    }
    case 'enum':
      return typeof value === 'string' && field.options.some(([option]) => option === value) ? value : undefined
    case 'multi': {
      const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',').map((part) => part.trim()).filter(Boolean) : null
      if (!list || !list.every((entry) => typeof entry === 'string' && field.options.some(([option]) => option === entry))) return undefined
      return field.options.map(([option]) => option).filter((option) => list.includes(option))
    }
    case 'text':
      return typeof value === 'string' && value.length <= (field.maxLength ?? 200) ? value : undefined
    case 'color':
      return typeof value === 'string' && (value === '' || /^#[0-9a-f]{6}$/i.test(value)) ? value.toLowerCase() : undefined
  }
}

const same = (a: SettingValue, b: SettingValue) => Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a) === JSON.stringify(b) : a === b

/** 默认值 + 合法覆盖项。未知键、非法值一律丢弃。 */
export function resolveSettings(spec: PanelSpec, overrides: Settings): Settings {
  const out: Settings = {}
  for (const field of spec.fields) {
    const value = field.key in overrides ? coerce(field, overrides[field.key]) : undefined
    out[field.key] = value ?? field.default
  }
  return out
}

/** 只保留与默认值不同的合法项。 */
export function compactSettings(spec: PanelSpec, settings: Settings): Settings {
  const out: Settings = {}
  for (const field of spec.fields) {
    if (!(field.key in settings)) continue
    const value = coerce(field, settings[field.key])
    if (value !== undefined && !same(value, field.default)) out[field.key] = value
  }
  return out
}

export function setSetting(spec: PanelSpec, config: PanelConfig, key: string, value: unknown): PanelConfig | string {
  const field = spec.fields.find((item) => item.key === key)
  if (!field) return `没有设置项 ${key}`
  const next = coerce(field, value)
  if (next === undefined) return `${field.label}：值不合法`
  const settings = compactSettings(spec, { ...config.settings, [key]: next })
  return JSON.stringify(settings) === JSON.stringify(config.settings) ? config : { ...config, settings }
}

/** 列状态：已存顺序在前，规格里新增的列补在后面；固定列始终可见。 */
export function resolveColumns(specs: readonly ColumnSpec[] = [], saved: readonly ColumnState[] = []): ColumnState[] {
  const byId = new Map(specs.map((spec) => [spec.id, spec]))
  const out: ColumnState[] = []
  for (const entry of saved) {
    const spec = byId.get(entry.id)
    if (!spec || out.some((item) => item.id === entry.id)) continue
    const width = Number.isFinite(entry.width) ? Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, entry.width))) : spec.width
    out.push({ id: spec.id, visible: spec.fixed ? true : entry.visible, width })
  }
  for (const spec of specs) if (!out.some((item) => item.id === spec.id)) out.push({ id: spec.id, visible: spec.visible ?? true, width: spec.width })
  return out
}

export function updateColumn(specs: readonly ColumnSpec[] = [], config: PanelConfig, id: string, change: { visible?: boolean; width?: number }): PanelConfig | string {
  const spec = specs.find((item) => item.id === id)
  if (!spec) return `没有列 ${id}`
  if (spec.fixed && change.visible === false) return `${spec.label} 是固定列`
  const columns = resolveColumns(specs, config.columns).map((column) => column.id !== id ? column : {
    ...column,
    ...(change.visible !== undefined ? { visible: change.visible } : {}),
    ...(change.width !== undefined ? { width: change.width } : {}),
  })
  return { ...config, columns: resolveColumns(specs, columns) }
}

export function moveColumn(specs: readonly ColumnSpec[] = [], config: PanelConfig, id: string, to: number): PanelConfig | string {
  const columns = resolveColumns(specs, config.columns)
  const from = columns.findIndex((column) => column.id === id)
  if (from < 0) return `没有列 ${id}`
  const target = Math.max(0, Math.min(columns.length - 1, Math.trunc(to)))
  if (target === from) return config
  columns.splice(target, 0, columns.splice(from, 1)[0])
  return { ...config, columns }
}

/** 工具条：按保存的顺序排，keep 项不能隐藏。 */
export function orderedTools<T extends { id: string; keep?: boolean }>(tools: readonly T[], state: ToolbarState): { tool: T; hidden: boolean }[] {
  const rank = (id: string) => { const index = state.order.indexOf(id); return index < 0 ? state.order.length + tools.findIndex((tool) => tool.id === id) : index }
  return [...tools].sort((a, b) => rank(a.id) - rank(b.id)).map((tool) => ({ tool, hidden: !tool.keep && state.hidden.includes(tool.id) }))
}

export function setToolHidden(tools: readonly { id: string; keep?: boolean; label: string }[] = [], config: PanelConfig, id: string, hidden: boolean): PanelConfig | string {
  const tool = tools.find((item) => item.id === id)
  if (!tool) return `没有工具 ${id}`
  if (tool.keep && hidden) return `${tool.label} 不能隐藏`
  const rest = config.toolbar.hidden.filter((item) => item !== id)
  return { ...config, toolbar: { ...config.toolbar, hidden: hidden ? [...rest, id] : rest } }
}

export function moveTool(tools: readonly { id: string; keep?: boolean }[] = [], config: PanelConfig, id: string, to: number): PanelConfig | string {
  const ids = orderedTools(tools, config.toolbar).map(({ tool }) => tool.id)
  const from = ids.indexOf(id)
  if (from < 0) return `没有工具 ${id}`
  const target = Math.max(0, Math.min(ids.length - 1, Math.trunc(to)))
  ids.splice(target, 0, ids.splice(from, 1)[0])
  return { ...config, toolbar: { ...config.toolbar, order: ids } }
}

export function snapshot(spec: PanelSpec, config: PanelConfig): TemplateSnapshot {
  return {
    settings: compactSettings(spec, config.settings),
    columns: resolveColumns(spec.columns, config.columns),
    toolbar: { hidden: [...config.toolbar.hidden], order: [...config.toolbar.order] },
    layers: config.layers.map((layer) => ({ ...layer })),
  }
}

/** 某一页（设置窗左栏一节）恢复默认：去掉这一页字段的覆盖项。 */
export function resetTab(spec: PanelSpec, config: PanelConfig, tab: string): PanelConfig | string {
  const keys = new Set(spec.fields.filter((field) => field.tab === tab).map((field) => field.key))
  if (!keys.size) return `没有设置页 ${tab}`
  const settings = Object.fromEntries(Object.entries(config.settings).filter(([key]) => !keys.has(key)))
  return Object.keys(settings).length === Object.keys(config.settings).length ? config : { ...config, settings }
}

const MAX_LAYERS = 64

export function addLayer(config: PanelConfig, ref: string, id: string): PanelConfig | string {
  if (!ref) return '没有指定指标'
  if (config.layers.length >= MAX_LAYERS) return `最多 ${MAX_LAYERS} 个`
  const layer: Layer = { id, ref, hidden: false }
  return { ...config, layers: [...config.layers, layer] }
}

export function updateLayer(config: PanelConfig, id: string, change: { hidden?: boolean; remove?: boolean }): PanelConfig | string {
  if (!config.layers.some((layer) => layer.id === id)) return `没有图层 ${id}`
  const layers = change.remove ? config.layers.filter((layer) => layer.id !== id)
    : config.layers.map((layer) => layer.id === id && change.hidden !== undefined ? { ...layer, hidden: change.hidden } : layer)
  return { ...config, layers }
}

export function sameSnapshot(spec: PanelSpec, a: TemplateSnapshot, b: TemplateSnapshot): boolean {
  return JSON.stringify(snapshot(spec, { ...a, template: null })) === JSON.stringify(snapshot(spec, { ...b, template: null }))
}

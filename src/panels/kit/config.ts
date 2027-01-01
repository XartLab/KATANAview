// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import type {
  AgentOrigin,
  ColumnSpec,
  ColumnState,
  FieldSpec,
  Layer,
  LayerParams,
  LayerVersion,
  PanelAction,
  PanelConfig,
  PanelSpec,
  SettingValue,
  Settings,
  TemplateSnapshot,
  ToolbarState,
} from './types'
import { textOf, type Text } from '../../i18n/text'

// 设置模型（移植自原型 kcore.js 的 KSet：schema → coerce → 只存覆盖项）。纯函数，UI 与 Agent 共用。

/** 一个面板全部品种的绘图存档上限（localStorage 整个才 5MB 左右）；图片图形把图存成 data URL 随图形走，也算在里面。 */
export const MAX_DRAWINGS_BYTES = 300_000

const MIN_COLUMN_WIDTH = 24
export const MAX_COLUMN_WIDTH = 480

export function emptyConfig(): PanelConfig {
  return { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null }
}

/** 文本设置项的字符上限：省略时默认 200，null 或非有限数表示不限。 */
export function textMaxLength(maxLength?: number | null): number | undefined {
  if (maxLength === null) return undefined
  const limit = maxLength ?? 200
  return Number.isFinite(limit) ? limit : undefined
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
      const number =
        typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
      if (!Number.isFinite(number)) return undefined
      return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, number))
    }
    case 'enum':
      return typeof value === 'string' && (field.options.some(([option]) => option === value) || field.accepts?.(value))
        ? value
        : undefined
    case 'multi': {
      const list = Array.isArray(value)
        ? value
        : typeof value === 'string'
          ? value
              .split(',')
              .map((part) => part.trim())
              .filter(Boolean)
          : null
      if (
        !list ||
        !list.every((entry) => typeof entry === 'string' && field.options.some(([option]) => option === entry))
      )
        return undefined
      return field.options.map(([option]) => option).filter((option) => list.includes(option))
    }
    case 'list': {
      const list = Array.isArray(value)
        ? value
        : typeof value === 'string'
          ? value
              .split(',')
              .map((part) => part.trim())
              .filter(Boolean)
          : null
      const shape = new RegExp(field.pattern)
      if (
        !list ||
        !list.every((entry) => typeof entry === 'string' && shape.test(entry) && (field.valid?.(entry) ?? true))
      )
        return undefined
      return [...new Set(list as string[])].slice(0, field.max ?? 100)
    }
    case 'text': {
      if (typeof value !== 'string') return undefined
      const limit = textMaxLength(field.maxLength)
      return limit === undefined || value.length <= limit ? value : undefined
    }
    case 'color':
      return typeof value === 'string' && (value === '' || /^#[0-9a-f]{6}$/i.test(value))
        ? value.toLowerCase()
        : undefined
  }
}

const same = (a: SettingValue, b: SettingValue) =>
  Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a) === JSON.stringify(b) : a === b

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

/**
 * 设置从 before 变成 after：控制项（带 `resetOnChange`）变了，标了 `resetTo` 的相关项前后有一边填过就换成它。
 * 单项写入与整份替换都走这一个函数；没有要换的原样返回 after。
 */
export function clearStale(spec: PanelSpec, before: Settings, after: Settings): Settings {
  if (before === after) return after
  let out = after
  for (const field of spec.fields) {
    if (!field.resetOnChange || same(after[field.key] ?? field.default, before[field.key] ?? field.default)) continue
    for (const key of field.resetOnChange) {
      const resetTo = spec.fields.find((item) => item.key === key)?.resetTo
      if (resetTo !== undefined && (out[key] || before[key]) && out[key] !== resetTo) out = { ...out, [key]: resetTo }
    }
  }
  return out
}

export function setSetting(spec: PanelSpec, config: PanelConfig, key: string, value: unknown): PanelConfig | string {
  const field = spec.fields.find((item) => item.key === key)
  if (!field) return i18n._({ id: 'config.noField', message: '没有设置项 {key}', values: { key } })
  if (field.pref)
    return i18n._({
      id: 'config.globalPref',
      message: '{label}是全局设置，只能在界面的设置里改',
      values: { label: textOf(field.label) },
    })
  const next = coerce(field, value)
  if (next === undefined)
    return i18n._({ id: 'config.badValue', message: '{label}：值不合法', values: { label: textOf(field.label) } })
  const draft = { ...config.settings, [key]: next }
  if (field.resetOnChange && !same(next, config.settings[key] ?? field.default)) {
    for (const dependent of field.resetOnChange)
      if (spec.fields.find((item) => item.key === dependent)?.resetTo === undefined) delete draft[dependent]
  }
  const settings = compactSettings(spec, clearStale(spec, config.settings, draft))
  return JSON.stringify(settings) === JSON.stringify(config.settings) ? config : { ...config, settings }
}

/** 列状态：已存顺序在前，规格里新增的列补在后面；固定列始终可见。 */
export function resolveColumns(specs: readonly ColumnSpec[] = [], saved: readonly ColumnState[] = []): ColumnState[] {
  const byId = new Map(specs.map((spec) => [spec.id, spec]))
  const out: ColumnState[] = []
  for (const entry of saved) {
    const spec = byId.get(entry.id)
    if (!spec || out.some((item) => item.id === entry.id)) continue
    const width = Number.isFinite(entry.width)
      ? Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, entry.width)))
      : spec.width
    out.push({ id: spec.id, visible: spec.fixed ? true : entry.visible, width })
  }
  for (const spec of specs)
    if (!out.some((item) => item.id === spec.id))
      out.push({ id: spec.id, visible: spec.visible ?? true, width: spec.width })
  return out
}

export function updateColumn(
  specs: readonly ColumnSpec[] = [],
  config: PanelConfig,
  id: string,
  change: { visible?: boolean; width?: number },
): PanelConfig | string {
  const spec = specs.find((item) => item.id === id)
  if (!spec) return i18n._({ id: 'config.noColumn', message: '没有列 {id}', values: { id } })
  if (spec.fixed && change.visible === false)
    return i18n._({ id: 'config.fixedColumn', message: '{label} 是固定列', values: { label: spec.label } })
  const columns = resolveColumns(specs, config.columns).map((column) =>
    column.id !== id
      ? column
      : {
          ...column,
          ...(change.visible !== undefined ? { visible: change.visible } : {}),
          ...(change.width !== undefined ? { width: change.width } : {}),
        },
  )
  return { ...config, columns: resolveColumns(specs, columns) }
}

export function moveColumn(
  specs: readonly ColumnSpec[] = [],
  config: PanelConfig,
  id: string,
  to: number,
): PanelConfig | string {
  const columns = resolveColumns(specs, config.columns)
  const from = columns.findIndex((column) => column.id === id)
  if (from < 0) return i18n._({ id: 'config.noColumn', message: '没有列 {id}', values: { id } })
  const target = Math.max(0, Math.min(columns.length - 1, Math.trunc(to)))
  if (target === from) return config
  columns.splice(target, 0, columns.splice(from, 1)[0])
  return { ...config, columns }
}

/** 工具条：按保存的顺序排，keep 项不能隐藏。 */
export function orderedTools<T extends { id: string; keep?: boolean }>(
  tools: readonly T[],
  state: ToolbarState,
): { tool: T; hidden: boolean }[] {
  const rank = (id: string) => {
    const index = state.order.indexOf(id)
    return index < 0 ? state.order.length + tools.findIndex((tool) => tool.id === id) : index
  }
  return [...tools]
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((tool) => ({ tool, hidden: !tool.keep && state.hidden.includes(tool.id) }))
}

export function setToolHidden(
  tools: readonly { id: string; keep?: boolean; label: Text }[] = [],
  config: PanelConfig,
  id: string,
  hidden: boolean,
): PanelConfig | string {
  const tool = tools.find((item) => item.id === id)
  if (!tool) return i18n._({ id: 'config.noTool', message: '没有工具 {id}', values: { id } })
  if (tool.keep && hidden)
    return i18n._({ id: 'config.toolKeep', message: '{label} 不能隐藏', values: { label: textOf(tool.label) } })
  const rest = config.toolbar.hidden.filter((item) => item !== id)
  return { ...config, toolbar: { ...config.toolbar, hidden: hidden ? [...rest, id] : rest } }
}

export function moveTool(
  tools: readonly { id: string; keep?: boolean }[] = [],
  config: PanelConfig,
  id: string,
  to: number,
): PanelConfig | string {
  const ids = orderedTools(tools, config.toolbar).map(({ tool }) => tool.id)
  const from = ids.indexOf(id)
  if (from < 0) return i18n._({ id: 'config.noTool', message: '没有工具 {id}', values: { id } })
  const target = Math.max(0, Math.min(ids.length - 1, Math.trunc(to)))
  ids.splice(target, 0, ids.splice(from, 1)[0])
  return { ...config, toolbar: { ...config.toolbar, order: ids } }
}

/** 当前品种直接读写 grouping，切走才存入列表。这样预设、恢复自动也会覆盖该品种，其他品种不受影响。 */
export function switchBookGrouping(config: PanelConfig, from: string | null, to: string | null): PanelConfig {
  if (from === to) return config
  const { grouping, groupingBySymbol, ...settings } = config.settings
  if (grouping === undefined && groupingBySymbol === undefined) return config
  const saved = new Map<string, number>()
  if (Array.isArray(groupingBySymbol)) {
    for (const pair of groupingBySymbol) {
      const split = pair.lastIndexOf('=')
      const step = Number(pair.slice(split + 1))
      if (split > 0 && Number.isSafeInteger(step) && step > 0) saved.set(pair.slice(0, split), step)
    }
  }
  if (from) {
    saved.delete(from)
    if (typeof grouping === 'number' && Number.isSafeInteger(grouping) && grouping > 0) saved.set(from, grouping)
  }
  if (to) {
    const step = saved.get(to)
    if (step !== undefined) settings.grouping = step
    saved.delete(to)
  }
  if (saved.size) settings.groupingBySymbol = Array.from(saved, ([symbol, step]) => `${symbol}=${step}`)
  return { ...config, settings }
}

export function snapshot(spec: PanelSpec, config: PanelConfig): TemplateSnapshot {
  const settings = compactSettings(spec, config.settings)
  // 模板只分享当前档距，面板内部的其他品种记录只随工作区保存。
  if (spec.kind === 'orderBook') delete settings.groupingBySymbol
  return {
    settings,
    columns: resolveColumns(spec.columns, config.columns),
    toolbar: { hidden: [...config.toolbar.hidden], order: [...config.toolbar.order] },
    // 改之前的那份只跟这张图有关，不进模板。
    layers: config.layers.map(({ before: _before, ...layer }) => ({
      ...layer,
      ...(layer.params ? { params: { ...layer.params } } : {}),
    })),
  }
}

/** 某一页（设置窗左栏一节）恢复默认：去掉这一页字段的覆盖项。 */
export function resetTab(spec: PanelSpec, config: PanelConfig, tab: string): PanelConfig | string {
  const keys = new Set(spec.fields.filter((field) => field.tab === tab).map((field) => field.key))
  if (!keys.size) return i18n._({ id: 'config.noTab', message: '没有设置页 {tab}', values: { tab } })
  const settings = Object.fromEntries(Object.entries(config.settings).filter(([key]) => !keys.has(key)))
  return Object.keys(settings).length === Object.keys(config.settings).length ? config : { ...config, settings }
}

export const MAX_LAYERS = 64
const MAX_LAYER_PARAMS = 24

/** 图层参数的形状校验（具体取值由指标定义夹到范围内）。 */
export function isLayerParams(value: unknown): value is LayerParams {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return (
    entries.length <= MAX_LAYER_PARAMS &&
    entries.every(
      ([key, item]) =>
        key.length <= 32 &&
        (typeof item === 'boolean' ||
          (typeof item === 'number' && Number.isFinite(item)) ||
          (typeof item === 'string' && item.length <= 32)),
    )
  )
}

/** Agent 做的标记（#712）：要么两项都没有（人做的），要么 origin 合规、verified 是布尔。存档与模板导入共用。 */
export function isAgentMark(value: { origin?: unknown; verified?: unknown }): boolean {
  if (value.origin === undefined) return value.verified === undefined
  const origin = value.origin as Partial<AgentOrigin> | null
  return (
    typeof origin === 'object' &&
    origin !== null &&
    origin.kind === 'agent' &&
    typeof origin.agent === 'string' &&
    origin.agent.length >= 1 &&
    origin.agent.length <= 200 &&
    typeof origin.at === 'string' &&
    origin.at.length <= 40 &&
    typeof value.verified === 'boolean'
  )
}

const isVersion = (value: unknown): value is LayerVersion => {
  if (!value || typeof value !== 'object') return false
  const { script, params } = value as Partial<Layer>
  return (script === undefined || isScriptText(script)) && (params === undefined || isLayerParams(params))
}

/** 工作区存档与模板导入共用的图层校验。 */
export function isLayer(value: unknown): value is Layer {
  if (!value || typeof value !== 'object') return false
  const layer = value as Partial<Layer>
  return (
    typeof layer.id === 'string' &&
    typeof layer.ref === 'string' &&
    layer.ref.length <= 64 &&
    typeof layer.hidden === 'boolean' &&
    (layer.collapsed === undefined || typeof layer.collapsed === 'boolean') &&
    (layer.params === undefined || isLayerParams(layer.params)) &&
    (layer.script === undefined || isScriptText(layer.script)) &&
    (layer.scriptId === undefined || typeof layer.scriptId === 'string') &&
    (layer.before === undefined || isVersion(layer.before)) &&
    isAgentMark(layer)
  )
}

/** 图层和脚本归档保留完整源码，格式由对应引擎校验。 */
export const isScriptText = (value: unknown): value is string => typeof value === 'string'

export function addLayer(
  config: PanelConfig,
  ref: string,
  id: string,
  params?: LayerParams,
  script?: string,
  scriptId?: string,
): PanelConfig | string {
  if (!ref) return i18n._({ id: 'config.noRef', message: '没有指定指标' })
  if (config.layers.length >= MAX_LAYERS)
    return i18n._({ id: 'config.maxLayers', message: '最多 {max} 个', values: { max: MAX_LAYERS } })
  if (params !== undefined && !isLayerParams(params)) return i18n._({ id: 'config.badParams', message: '参数不合法' })
  if (script !== undefined && !isScriptText(script))
    return i18n._({ id: 'config.invalidScript', message: '脚本必须是文本' })
  const layer: Layer = {
    id,
    ref,
    hidden: false,
    ...(params && Object.keys(params).length ? { params } : {}),
    ...(script !== undefined ? { script } : {}),
    ...(scriptId ? { scriptId } : {}),
  }
  return { ...config, layers: [...config.layers, layer] }
}

const versionOf = ({ script, params }: Layer): LayerVersion => ({
  ...(script === undefined ? {} : { script }),
  ...(params ? { params } : {}),
})
const paramsKey = ({ params = {} }: Layer) =>
  JSON.stringify(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)))
const sameVersion = (a: Layer, b: Layer) => a.script === b.script && paramsKey(a) === paramsKey(b)

/**
 * 改一个图层：显示、折叠、参数（整份替换，空对象 = 全部恢复默认）、脚本、移除。
 * 脚本图层换了脚本或参数，改之前的留在 before。since 是这一轮改动开始时的图层（设置栏开着时连着调几下算一轮），没有就是改之前那一刻。
 */
export function updateLayer(
  config: PanelConfig,
  id: string,
  change: Omit<Extract<PanelAction, { type: 'layer' }>, 'type' | 'id'>,
  since?: Layer,
): PanelConfig | string {
  if (!config.layers.some((layer) => layer.id === id))
    return i18n._({ id: 'config.noLayer', message: '没有图层 {id}', values: { id } })
  if (change.params !== undefined && !isLayerParams(change.params))
    return i18n._({ id: 'config.badParams', message: '参数不合法' })
  if (change.script !== undefined && !isScriptText(change.script))
    return i18n._({ id: 'config.invalidScript', message: '脚本必须是文本' })
  if (change.remove) return { ...config, layers: config.layers.filter((layer) => layer.id !== id) }
  const layers = config.layers.map((layer) => {
    if (layer.id !== id) return layer
    const next: Layer = { ...layer, ...(change.hidden !== undefined ? { hidden: change.hidden } : {}) }
    if (change.collapsed === true) next.collapsed = true
    else if (change.collapsed === false) delete next.collapsed
    if (change.params !== undefined) {
      if (Object.keys(change.params).length > 0) next.params = { ...change.params }
      else delete next.params
    }
    if (change.script !== undefined) next.script = change.script
    if (layer.script !== undefined && !sameVersion(next, layer)) {
      const from = since?.script === undefined ? layer : since
      // 又改回了这一轮开始的样子：等于没改，留着更早的那份。
      if (!sameVersion(next, from)) next.before = versionOf(from)
      else if (from.before) next.before = from.before
      else delete next.before
    }
    if (change.before === null) delete next.before
    return next
  })
  return { ...config, layers }
}

/** 图层挪到第 to 位（副图的先后）：跟 moveColumn 一样，下标超出夹到头 / 尾。 */
export function moveLayer(config: PanelConfig, id: string, to: number): PanelConfig | string {
  const from = config.layers.findIndex((layer) => layer.id === id)
  if (from < 0) return i18n._({ id: 'config.noLayer', message: '没有图层 {id}', values: { id } })
  const target = Math.max(0, Math.min(config.layers.length - 1, Math.trunc(to)))
  if (target === from) return config
  const layers = [...config.layers]
  layers.splice(target, 0, layers.splice(from, 1)[0])
  return { ...config, layers }
}

/** 比模板时不看图层的「Agent · 未核对」标记（#712）：人点了「标为已核对」不算改了模板。 */
const unmarked = (snap: TemplateSnapshot): TemplateSnapshot => ({
  ...snap,
  layers: snap.layers.map(({ origin: _origin, verified: _verified, ...layer }) => layer),
})

export function sameSnapshot(spec: PanelSpec, a: TemplateSnapshot, b: TemplateSnapshot): boolean {
  return (
    JSON.stringify(unmarked(snapshot(spec, { ...a, template: null }))) ===
    JSON.stringify(unmarked(snapshot(spec, { ...b, template: null })))
  )
}

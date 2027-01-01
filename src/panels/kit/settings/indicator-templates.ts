// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { scriptVersionKey } from '../../../analysis/script/library'
import { addLayer, isLayerParams, isScriptText, MAX_LAYERS } from '../config'
import type { Layer, PanelConfig } from '../types'

// 指标模板（#699，照 TradingView 顶栏的 Indicator templates：存下图上的一组指标与参数，在别的图上一键套用，套用时换掉那张图原有的指标；
// TradingView 的模板还能选带上品种与周期，我们只存指标，2026-10-26 读 tradingview.com 帮助页「Indicator templates」，原文没读到：待核对）。
// 存在个人偏好里，跟账户走，不属于哪个工作区；不存品种、画图，也不存比较品种这类不是指标的图层。

/** 偏好里最多存多少个指标模板。 */
export const MAX_INDICATOR_TEMPLATES = 50
export const MAX_INDICATOR_TEMPLATE_NAME = 60

/** 模板里的一个指标：图层去掉 id（套用时现发新的）。 */
export type TemplateLayer = Omit<Layer, 'id'>
export type IndicatorTemplate = { name: string; layers: TemplateLayer[] }
type CompactedTemplateLayer = Omit<TemplateLayer, 'script' | 'before'> & {
  script?: string
  scriptVersion?: string
}
type CompactedIndicatorTemplate = { name: string; layers: CompactedTemplateLayer[] }

const decodeLayer = (value: unknown, sources?: ReadonlyMap<string, string>): TemplateLayer | null => {
  if (!value || typeof value !== 'object') return null
  const { ref, hidden, collapsed, params, script, scriptId, scriptVersion } = value as Record<string, unknown>
  if (typeof ref !== 'string' || ref === '') return null
  if (params !== undefined && !isLayerParams(params)) return null
  if (scriptId !== undefined && (typeof scriptId !== 'string' || scriptId === '')) return null
  let resolvedScript: string | undefined
  if (scriptVersion !== undefined) {
    if (typeof scriptVersion !== 'string' || !scriptId) return null
    const text = sources?.get(scriptVersion)
    if (text === undefined || scriptVersionKey(scriptId, text) !== scriptVersion) return null
    resolvedScript = text
  } else if (script !== undefined) {
    if (!isScriptText(script)) return null
    resolvedScript = script
  }
  return {
    ref,
    hidden: hidden === true,
    ...(collapsed === true ? { collapsed: true } : {}),
    ...(params !== undefined && Object.keys(params).length ? { params } : {}),
    ...(resolvedScript !== undefined ? { script: resolvedScript } : {}),
    ...(scriptId ? { scriptId } : {}),
  }
}

/** 偏好里读回来的模板：形状不对的丢掉，名字重复的留第一个；支持旧内联脚本与去重后的 scriptVersion 引用。 */
export function decodeIndicatorTemplates(value: unknown, sources?: ReadonlyMap<string, string>): IndicatorTemplate[] {
  if (!Array.isArray(value)) return []
  const out: IndicatorTemplate[] = []
  for (const item of value.slice(0, MAX_INDICATOR_TEMPLATES)) {
    if (!item || typeof item !== 'object') continue
    const { name, layers } = item as { name?: unknown; layers?: unknown }
    if (typeof name !== 'string' || name.trim() !== name || name === '' || name.length > MAX_INDICATOR_TEMPLATE_NAME)
      continue
    if (!Array.isArray(layers) || layers.length === 0 || layers.length > MAX_LAYERS) continue
    if (out.some((template) => template.name === name)) continue
    const decoded = layers.map((layer) => decodeLayer(layer, sources))
    if (decoded.some((layer) => layer === null)) continue
    out.push({ name, layers: decoded as TemplateLayer[] })
  }
  return out
}

/** 本机偏好落盘时将已入库脚本压成 scriptVersion 引用，避免在偏好里重复拷贝长脚本正文。 */
export function compactIndicatorTemplates(
  templates: readonly IndicatorTemplate[],
  sources: ReadonlyMap<string, string>,
): CompactedIndicatorTemplate[] {
  return templates.map((template) => ({
    name: template.name,
    layers: template.layers.map((layer): CompactedTemplateLayer => {
      if (!layer.scriptId || layer.script === undefined) return layer
      const key = scriptVersionKey(layer.scriptId, layer.script)
      if (layer.script.length <= key.length + 'version'.length || sources.get(key) !== layer.script) return layer
      const { script: _script, before: _before, ...rest } = layer
      return { ...rest, scriptVersion: key }
    }),
  }))
}

/** 图上要存进模板的指标：只要指标图层（isIndicator），去掉 id 与改前对照 before。 */
export const templateLayers = (layers: readonly Layer[], isIndicator: (ref: string) => boolean): TemplateLayer[] =>
  layers.filter((layer) => isIndicator(layer.ref)).map(({ id: _id, before: _before, ...rest }) => rest)

/** 存一个模板：同名的原地替换，新名字加在最后。名字不对、没有指标、满了回原因。 */
export function saveIndicatorTemplate(
  list: readonly IndicatorTemplate[],
  name: string,
  layers: readonly TemplateLayer[],
): IndicatorTemplate[] | string {
  const trimmed = name.trim()
  if (trimmed === '') return t`给模板起个名字`
  if (trimmed.length > MAX_INDICATOR_TEMPLATE_NAME) return t`名字最长 ${MAX_INDICATOR_TEMPLATE_NAME} 个字`
  if (layers.length === 0) return t`图上没有指标，没什么可存的`
  const template = { name: trimmed, layers: [...layers] }
  const index = list.findIndex((item) => item.name === trimmed)
  if (index >= 0) return list.map((item, at) => (at === index ? template : item))
  if (list.length >= MAX_INDICATOR_TEMPLATES) return t`指标模板满了（最多 ${MAX_INDICATOR_TEMPLATES} 个），先删几个`
  return [...list, template]
}

/**
 * 套用模板：换掉图上原有的指标（不是指标的图层，如比较品种，留着），模板里的指标按顺序加在后面，id 由 newId 现发。
 * 加不进去（超过图层上限、参数不合法）回原因，图不变。
 */
export function applyIndicatorTemplate(
  config: PanelConfig,
  template: IndicatorTemplate,
  isIndicator: (ref: string) => boolean,
  newId: () => string,
): PanelConfig | string {
  let next: PanelConfig = { ...config, layers: config.layers.filter((layer) => !isIndicator(layer.ref)) }
  for (const layer of template.layers) {
    const added = addLayer(next, layer.ref, newId(), layer.params, layer.script, layer.scriptId)
    if (typeof added === 'string') return added
    const last = added.layers.length - 1
    const placed: Layer = {
      ...added.layers[last],
      hidden: layer.hidden,
      ...(layer.collapsed ? { collapsed: true } : {}),
    }
    next = { ...added, layers: [...added.layers.slice(0, last), placed] }
  }
  return next
}

// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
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

const decodeLayer = (value: unknown): TemplateLayer | null => {
  if (!value || typeof value !== 'object') return null
  const { ref, hidden, collapsed, params, script } = value as Record<string, unknown>
  if (typeof ref !== 'string' || ref === '') return null
  if (params !== undefined && !isLayerParams(params)) return null
  if (script !== undefined && !isScriptText(script)) return null
  return {
    ref,
    hidden: hidden === true,
    ...(collapsed === true ? { collapsed: true } : {}),
    ...(params !== undefined && Object.keys(params).length ? { params } : {}),
    ...(script !== undefined ? { script } : {}),
  }
}

/** 偏好里读回来的模板：形状不对的丢掉，名字重复的留第一个。 */
export function decodeIndicatorTemplates(value: unknown): IndicatorTemplate[] {
  if (!Array.isArray(value)) return []
  const out: IndicatorTemplate[] = []
  for (const item of value.slice(0, MAX_INDICATOR_TEMPLATES)) {
    if (!item || typeof item !== 'object') continue
    const { name, layers } = item as { name?: unknown; layers?: unknown }
    if (typeof name !== 'string' || name.trim() !== name || name === '' || name.length > MAX_INDICATOR_TEMPLATE_NAME)
      continue
    if (!Array.isArray(layers) || layers.length === 0 || layers.length > MAX_LAYERS) continue
    if (out.some((template) => template.name === name)) continue
    const decoded = layers.map(decodeLayer)
    if (decoded.some((layer) => layer === null)) continue
    out.push({ name, layers: decoded as TemplateLayer[] })
  }
  return out
}

/** 图上要存进模板的指标：只要指标图层（isIndicator），去掉 id。 */
export const templateLayers = (layers: readonly Layer[], isIndicator: (ref: string) => boolean): TemplateLayer[] =>
  layers.filter((layer) => isIndicator(layer.ref)).map(({ id: _id, ...rest }) => rest)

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
    const added = addLayer(next, layer.ref, newId(), layer.params, layer.script)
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

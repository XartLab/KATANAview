// SPDX-License-Identifier: AGPL-3.0-only
import type { FieldSpec, Layer, LayerInput, LayerParams, PanelConfig, PanelSpec } from './types'

// 设置窗的结构（照 OpenMarket 高级设置）：左栏是对象——面板主页、单独成页的小节（Footprint）、图上每个图层；
// 右边一页往下滚，分小节。纯函数，UI 与测试共用。

export type SettingsSection = {
  id: string
  name: string
  kind: 'fields' | 'columns' | 'toolbar'
  fields: readonly FieldSpec[]
}
export type SettingsPage = {
  id: string
  name: string
  kind: 'panel' | 'object' | 'layer'
  sections: SettingsSection[]
  layer?: Layer
}

export const PANEL_PAGE = 'panel'

export function settingsPages(
  spec: PanelSpec,
  config: PanelConfig,
  layerName: (layer: Layer) => string,
): SettingsPage[] {
  const objectTabs = new Set(spec.objectTabs ?? [])
  const fieldsOf = (tab: string) => spec.fields.filter((field) => field.tab === tab)
  const sections: SettingsSection[] = spec.tabs
    .filter(([id]) => !objectTabs.has(id) && fieldsOf(id).length > 0)
    .map(([id, name]) => ({ id, name, kind: 'fields', fields: fieldsOf(id) }))
  if (spec.columns?.length) sections.push({ id: 'columns', name: '列', kind: 'columns', fields: [] })
  if (spec.tools?.length) sections.push({ id: 'toolbar', name: '工具条', kind: 'toolbar', fields: [] })
  const pages: SettingsPage[] = [{ id: PANEL_PAGE, name: spec.settingsTitle ?? '面板', kind: 'panel', sections }]
  for (const [id, name] of spec.tabs) {
    if (!objectTabs.has(id)) continue
    const groups = new Map<string, FieldSpec[]>()
    for (const field of fieldsOf(id)) {
      const group = field.group ?? name
      groups.set(group, [...(groups.get(group) ?? []), field])
    }
    pages.push({
      id,
      name,
      kind: 'object',
      sections: [...groups].map(([group, fields]) => ({ id: `${id}:${group}`, name: group, kind: 'fields', fields })),
    })
  }
  // 同名的图层（两个 RSI、几条提醒）从第二个起带序号，左栏才分得开。
  const seen = new Map<string, number>()
  for (const layer of config.layers) {
    const name = layerName(layer)
    const count = (seen.get(name) ?? 0) + 1
    seen.set(name, count)
    pages.push({ id: layer.id, name: count > 1 ? `${name} ${count}` : name, kind: 'layer', sections: [], layer })
  }
  return pages
}

/** 打开设置时的落点：一页，或主页里的一节；找不到就回主页。 */
export function locateSettings(
  pages: readonly SettingsPage[],
  target: string | undefined,
): { page: string; section?: string } {
  if (!target) return { page: PANEL_PAGE }
  if (pages.some((page) => page.id === target)) return { page: target }
  const owner = pages.find((page) => page.sections.some((section) => section.id === target))
  return owner ? { page: owner.id, section: target } : { page: PANEL_PAGE }
}

/** 图层页的「重置」：只清这一页上的参数，不在页上的（比较图层的品种）留着。 */
export function resetLayerParams(params: LayerParams, inputs: readonly LayerInput[] | string): LayerParams {
  const keys = typeof inputs === 'string' ? [] : inputs.map((input) => input.key)
  return Object.fromEntries(Object.entries(params).filter(([key]) => !keys.includes(key)))
}

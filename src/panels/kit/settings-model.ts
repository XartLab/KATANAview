// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { sourceText } from './label-text'
import { textOf } from '../../i18n/text'
import type { FieldSpec, Layer, LayerInput, LayerParams, PanelConfig, PanelSpec } from './types'

// 设置栏的结构（照 OpenMarket 设置栏，#352）：顶上是对象（面板本体 / 图上每个图层），对象下面一排页签，一次看一页；
// 页里按字段 group 分小节。纯函数，UI、store 与测试共用。

export type SettingsGroup = {
  id: string
  name: string
  fields: readonly FieldSpec[]
  /** 「重置」是清整个页签（普通页签）还是只把这一组的字段改回默认（页内分了几组的页签）。 */
  resetsTab: boolean
}
export type SettingsTab = {
  id: string
  name: string
  kind: 'fields' | 'columns' | 'toolbar'
  groups: SettingsGroup[]
}
export type SettingsObject = {
  id: string
  name: string
  kind: 'panel' | 'layer'
  /** 面板本体有页签；图层没有（一页：显示、参数、移除）。 */
  tabs: SettingsTab[]
  layer?: Layer
  /** 图层的色点颜色（spec.layerColor 给的）；面板本体和没有颜色的图层没有。 */
  color?: string
}

export const PANEL_OBJECT = 'panel'

export function settingsObjects(
  spec: PanelSpec,
  config: PanelConfig,
  layerName: (layer: Layer) => string,
  layerColor?: (layer: Layer) => string | undefined,
): SettingsObject[] {
  const grouped = new Set(spec.objectTabs ?? [])
  const fieldsOf = (tab: string) => spec.fields.filter((field) => field.tab === tab)
  const tabs: SettingsTab[] = spec.tabs
    .filter(([id]) => fieldsOf(id).length > 0)
    .map(([id, tabName]): SettingsTab => {
      const name = textOf(tabName)
      if (!grouped.has(id))
        return { id, name, kind: 'fields', groups: [{ id, name, fields: fieldsOf(id), resetsTab: true }] }
      const groups = new Map<string, FieldSpec[]>()
      for (const field of fieldsOf(id)) {
        // 小节 id 用源文，不随界面语言变；显示的名字现翻。
        const group = field.group === undefined ? sourceText(tabName) : sourceText(field.group)
        groups.set(group, [...(groups.get(group) ?? []), field])
      }
      return {
        id,
        name,
        kind: 'fields',
        groups: [...groups].map(([group, fields]) => ({
          id: `${id}:${group}`,
          name: fields[0].group === undefined ? name : textOf(fields[0].group),
          fields,
          resetsTab: false,
        })),
      }
    })
  // 不用 Lingui 宏：这个文件被 Node 跑的 e2e 经 workspace/model.ts 引入（scripts/e2e-node-macros.test.ts 会拦）。
  const columnsName = i18n._({ id: 'settings.columns', message: '列' })
  const toolbarName = i18n._({ id: 'settings.toolbar', message: '工具条' })
  const panelName = i18n._({ id: 'settings.panel', message: '面板' })
  if (spec.columns?.length)
    tabs.push({
      id: 'columns',
      name: columnsName,
      kind: 'columns',
      groups: [{ id: 'columns', name: columnsName, fields: [], resetsTab: false }],
    })
  if (spec.tools?.length)
    tabs.push({
      id: 'toolbar',
      name: toolbarName,
      kind: 'toolbar',
      groups: [{ id: 'toolbar', name: toolbarName, fields: [], resetsTab: false }],
    })
  const objects: SettingsObject[] = [
    {
      id: PANEL_OBJECT,
      name: spec.settingsTitle === undefined ? panelName : textOf(spec.settingsTitle),
      kind: 'panel',
      tabs,
    },
  ]
  // 同名的图层（两个 RSI、几条提醒）从第二个起带序号，菜单里才分得开。
  const seen = new Map<string, number>()
  for (const layer of config.layers) {
    const name = layerName(layer)
    const count = (seen.get(name) ?? 0) + 1
    seen.set(name, count)
    const color = layerColor?.(layer)
    objects.push({
      id: layer.id,
      name: count > 1 ? `${name} ${count}` : name,
      kind: 'layer',
      tabs: [],
      layer,
      ...(color && { color }),
    })
  }
  return objects
}

export type SettingsPlace = { object: string; tab: string | null }

/**
 * 打开设置时的落点：一个图层、面板本体的一个页签（也认页签里的一组的 id），找不到就回面板本体的第一页。
 * 面板本体一页都没有（没有字段、列、工具条）时 tab 是 null。
 */
export function locateSettings(objects: readonly SettingsObject[], target: string | null | undefined): SettingsPlace {
  const panel = objects.find((item) => item.kind === 'panel')
  const first = panel?.tabs[0]?.id ?? null
  if (!target || !panel) return { object: panel?.id ?? PANEL_OBJECT, tab: first }
  const layer = objects.find((item) => item.kind === 'layer' && item.id === target)
  if (layer) return { object: layer.id, tab: null }
  const tab = panel.tabs.find((item) => item.id === target || item.groups.some((group) => group.id === target))
  return { object: panel.id, tab: tab?.id ?? first }
}

export const samePlace = (a: SettingsPlace, b: SettingsPlace) => a.object === b.object && a.tab === b.tab

/**
 * settings 动作之后设置栏看哪一页（null 是关）。current 是这个面板的栏现在看的页（关着或开在别的面板上是 null）。
 * 关：target 是 null；toggle 且栏开着、落点跟现在一样（或没指定页）也是关；栏已经开着时不带目标的「打开」保持原样
 * （右键菜单的「设置…」不该把人从正看的页拉回第一页）；其余是切到 target。store 与测试台共用。
 */
export function nextSettingsTarget(
  objects: readonly SettingsObject[],
  current: string | null,
  action: { target: string | null; toggle?: boolean },
): string | null {
  if (action.target === null) return null
  const here = current === null ? null : locateSettings(objects, current)
  if (action.toggle && here && (action.target === '' || samePlace(here, locateSettings(objects, action.target))))
    return null
  if (action.target === '' && here) return current
  return action.target
}

/** 图层页的「重置」：只清这一页上的参数，不在页上的（比较图层的品种）留着。 */
export function resetLayerParams(params: LayerParams, inputs: readonly LayerInput[] | string): LayerParams {
  const keys = typeof inputs === 'string' ? [] : inputs.map((input) => input.key)
  return Object.fromEntries(Object.entries(params).filter(([key]) => !keys.includes(key)))
}

/** 设置栏的宽度：默认值、范围与「放不下就改浮层」的阈值。出处与理由见 DockLayout.tsx 开头的注释。 */
export const DOCK_WIDTH_DEFAULT = 280
export const DOCK_WIDTH_MIN = 240
export const DOCK_WIDTH_MAX = 480
/** 面板内容区宽度减去栏宽，剩下的图表区域不到这个数就把栏改成浮在图上的抽屉。 */
export const DOCK_MIN_MAIN = 360

export const clampDockWidth = (width: number) => Math.round(Math.min(DOCK_WIDTH_MAX, Math.max(DOCK_WIDTH_MIN, width)))

/** 栏是并排（图表相应变窄）还是浮在图上：看内容区总宽。宽度没量到（0）时按并排。 */
export const dockMode = (contentWidth: number, dockWidth: number): 'docked' | 'drawer' =>
  contentWidth > 0 && contentWidth - dockWidth < DOCK_MIN_MAIN ? 'drawer' : 'docked'

/**
 * 页签条放得下哪几个（返回下标，保持原顺序）。widths 是每个页签的宽度，room 是页签条的可用宽度，gap 是页签之间的间距，
 * moreSpace 是放不下时「全部页签」按钮要占的宽度。全放得下就全放；放不下时当前页签（current）先占好位置，其余的从头往后放——
 * 被收起的整个不画，不出现被切掉一半的页签，当前页签永远完整可见。
 */
export function fitTabs(
  widths: readonly number[],
  room: number,
  gap: number,
  current: number,
  moreSpace: number,
): number[] {
  const all = widths.map((_, index) => index)
  const span = (indexes: readonly number[]) =>
    indexes.reduce((sum, index) => sum + widths[index], 0) + gap * Math.max(0, indexes.length - 1)
  if (span(all) <= room) return all
  const limit = room - moreSpace
  // 当前页签先占好位置，其余的从头往后放，放到放不下为止（前缀，不跳着放，页签顺序跟菜单里一致）。
  const kept = new Set(current >= 0 ? [current] : [])
  for (const index of all) {
    if (kept.has(index)) continue
    if (span([...kept, index].sort((x, y) => x - y)) > limit) break
    kept.add(index)
  }
  return [...kept].sort((x, y) => x - y)
}

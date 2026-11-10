// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { sourceText } from './label-text'
import { textOf } from '../../i18n/text'
import type { FieldSpec, Layer, LayerInput, LayerParams, PanelAction, PanelConfig, PanelSpec, Settings } from './types'

// 设置窗的结构（照 TradingView 设置窗，#1745）：对象是面板本体或图上的一个图层；面板本体有左边竖排的分类（页签），一次看一页；
// 页里按字段 group 分小节。纯函数，UI、store 与测试共用。

export type SettingsGroup = {
  id: string
  name: string
  /** 字段 group 的源文（spec.groupTitle 按它认是哪一组）；整页一组的页签是页签名的源文。 */
  source: string
  fields: readonly FieldSpec[]
  /** 「重置」是清整个页签（普通页签）还是只把这一组的字段改回默认（页内分了几组的页签）。 */
  resetsTab: boolean
}
export type SettingsTab = {
  id: string
  name: string
  kind: 'fields' | 'columns' | 'toolbar'
  groups: SettingsGroup[]
  /** 列在左边分类里（spec.unlistedTabs 里的不列，只能用 openSettings(id) 打开）。 */
  listed: boolean
  /** 还没做的功能页（spec.placeholderTabs）：没有字段，页里写「未实装」。 */
  placeholder: boolean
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
  const unlisted = new Set(spec.unlistedTabs ?? [])
  const placeholders = new Set(spec.placeholderTabs ?? [])
  const fieldsOf = (tab: string) => spec.fields.filter((field) => field.tab === tab)
  const tabs: SettingsTab[] = spec.tabs
    .filter(([id]) => fieldsOf(id).length > 0 || placeholders.has(id))
    .map(([id, tabName]): SettingsTab => {
      const name = textOf(tabName)
      const flags = { listed: !unlisted.has(id), placeholder: fieldsOf(id).length === 0 }
      if (!grouped.has(id))
        return {
          id,
          name,
          kind: 'fields',
          groups: [{ id, name, source: sourceText(tabName), fields: fieldsOf(id), resetsTab: true }],
          ...flags,
        }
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
          source: group,
          fields,
          resetsTab: false,
        })),
        ...flags,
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
      groups: [{ id: 'columns', name: columnsName, source: 'columns', fields: [], resetsTab: false }],
      listed: !unlisted.has('columns'),
      placeholder: false,
    })
  if (spec.tools?.length)
    tabs.push({
      id: 'toolbar',
      name: toolbarName,
      kind: 'toolbar',
      groups: [{ id: 'toolbar', name: toolbarName, source: 'toolbar', fields: [], resetsTab: false }],
      listed: !unlisted.has('toolbar'),
      placeholder: false,
    })
  const objects: SettingsObject[] = [
    {
      id: PANEL_OBJECT,
      name: spec.settingsTitle === undefined ? panelName : textOf(spec.settingsTitle),
      kind: 'panel',
      tabs,
    },
  ]
  // 同名的图层（两个 RSI、几条提醒）从第二个起带序号，列表里才分得开。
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

export type SettingsSegment = { name: string | null; tabs: SettingsTab[] }

/**
 * 左边分类的分段：按 spec.tabSegments 把列出来的分类分成几段（段名是小标题）；没列进任何一段的排在最后、不带标题；
 * 没有分段的面板整个是一段、不带标题。不列的分类（SettingsTab.listed 为 false）不出现。
 */
export function settingsSegments(spec: PanelSpec, tabs: readonly SettingsTab[]): SettingsSegment[] {
  const listed = tabs.filter((tab) => tab.listed)
  if (!spec.tabSegments) return listed.length ? [{ name: null, tabs: listed }] : []
  const used = new Set<string>()
  const out: SettingsSegment[] = []
  for (const [name, ids] of spec.tabSegments) {
    const hit = ids.flatMap((id) => listed.filter((tab) => tab.id === id))
    for (const tab of hit) used.add(tab.id)
    if (hit.length) out.push({ name: textOf(name), tabs: hit })
  }
  const rest = listed.filter((tab) => !used.has(tab.id))
  if (rest.length) out.push({ name: null, tabs: rest })
  return out
}

/** 现在画出来的字段（visibleWhen 不满足的不画）。 */
export const visibleFields = (fields: readonly FieldSpec[], settings: Readonly<Record<string, unknown>>) =>
  fields.filter((field) => field.visibleWhen === undefined || field.visibleWhen(settings as Settings))

export type FieldRow = { field: FieldSpec; partner?: FieldSpec }

/** 字段合成行：pairedWith 指着的那个字段并进第一个字段的行（画两个色块），自己不再占一行。指着的字段不在这一组里就不合。 */
export function fieldRows(fields: readonly FieldSpec[]): FieldRow[] {
  const partners = new Map<string, FieldSpec>()
  for (const field of fields) {
    const partner = field.pairedWith === undefined ? undefined : fields.find((item) => item.key === field.pairedWith)
    if (partner) partners.set(field.key, partner)
  }
  const taken = new Set([...partners.values()].map((field) => field.key))
  return fields.filter((field) => !taken.has(field.key)).map((field) => ({ field, partner: partners.get(field.key) }))
}

/** 一个分类里现在画出来的项数（左边分类后面的数字）：合成一行的算一项。 */
export const countRows = (tab: SettingsTab, settings: Readonly<Record<string, unknown>>) =>
  tab.groups.reduce((sum, group) => sum + fieldRows(visibleFields(group.fields, settings)).length, 0)

/** 搜索：只比项的名称（行名、两个字段各自的名称），不比说明。空串匹配所有。 */
export function rowMatches(row: FieldRow, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return [row.field.label, row.field.rowLabel, row.partner?.label].some(
    (text) => text !== undefined && textOf(text).toLowerCase().includes(needle),
  )
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * 取消：把面板改回打开设置窗时的样子要发的动作。设置按键改回（打开时没有的改回默认值）、图层的显示与参数改回、
 * 关联的模板改回（模板还在时）。打开之后新加的图层、被删掉或被模板换掉的图层不处理。
 */
export function restoreActions(spec: PanelSpec, before: PanelConfig, now: PanelConfig): PanelAction[] {
  const actions: PanelAction[] = []
  for (const key of new Set([...Object.keys(before.settings), ...Object.keys(now.settings)])) {
    if (sameValue(before.settings[key], now.settings[key])) continue
    const field = spec.fields.find((item) => item.key === key)
    if (!field || field.pref) continue
    actions.push({ type: 'set', key, value: (key in before.settings ? before.settings[key] : field.default) as never })
  }
  for (const layer of before.layers) {
    const current = now.layers.find((item) => item.id === layer.id)
    if (!current || (current.hidden === layer.hidden && sameValue(current.params ?? {}, layer.params ?? {}))) continue
    actions.push({ type: 'layer', id: layer.id, hidden: layer.hidden, params: layer.params ?? {} })
  }
  if (before.template !== now.template && before.template !== null)
    actions.push({ type: 'template', op: 'link', name: before.template })
  return actions
}

export type SettingsPlace = { object: string; tab: string | null }

/**
 * 打开设置时的落点：一个图层、面板本体的一个页签（也认页签里的一组的 id），找不到就回面板本体的第一个列出来的页签。
 * 面板本体一页都没有（没有字段、列、工具条）时 tab 是 null。
 */
export function locateSettings(objects: readonly SettingsObject[], target: string | null | undefined): SettingsPlace {
  const panel = objects.find((item) => item.kind === 'panel')
  const first = (panel?.tabs.find((tab) => tab.listed) ?? panel?.tabs[0])?.id ?? null
  if (!target || !panel) return { object: panel?.id ?? PANEL_OBJECT, tab: first }
  const layer = objects.find((item) => item.kind === 'layer' && item.id === target)
  if (layer) return { object: layer.id, tab: null }
  const tab = panel.tabs.find((item) => item.id === target || item.groups.some((group) => group.id === target))
  return { object: panel.id, tab: tab?.id ?? first }
}

export const samePlace = (a: SettingsPlace, b: SettingsPlace) => a.object === b.object && a.tab === b.tab

/**
 * settings 动作之后设置窗看哪一页（null 是关）。current 是这个面板的窗现在看的页（关着或开在别的面板上是 null）。
 * 关：target 是 null；toggle 且窗开着、落点跟现在一样（或没指定页）也是关；窗已经开着时不带目标的「打开」保持原样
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

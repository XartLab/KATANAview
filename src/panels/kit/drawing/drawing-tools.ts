// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/ColorPanel.tsx（自定义颜色）改写，取自 28b5ede（2026-10-22）。
// 以及 templates.ts（每个工具一份模板列表、按名字排序；工具的默认样式在每次改样式时记下）改写。
// 改动：OpenTrader 存在它自己的 kv 里；这里存进个人偏好（跟账户走，所有工作区、所有图共用），修改只经 DrawingToolAction。
// 收藏条的位置与横竖照 favorite-tools.ts（取自 28b5ede）的 pos 改写：OpenTrader 的 kv 换成这里；它没有横竖，竖放是 #912 要的。

import type { DrawingStyle } from '@katanaview/chart'

/** 自定义颜色最多存几个（OpenTrader 的 MAX_CUSTOM）。 */
export const MAX_CUSTOM_COLORS = 20

/** 存下的绘图模板：样式（文字类连文字）。 */
export type DrawingTemplate = { name: string; style: DrawingStyle; text?: string }
export const MAX_TEMPLATE_NAME = 64
const MAX_TEMPLATES_PER_KIND = 100

export type DrawingToolPrefs = {
  /** 每种工具一份模板，按名字排序（数字按数值比）。 */
  templates: Record<string, DrawingTemplate[]>
  /** 每种工具用户存下的默认样式：下一个这种绘图从它起步（每次从界面改样式都记，文字内容不记）。 */
  kindDefaults: Record<string, DrawingStyle>
  /** 颜色面板里「+」加的自定义颜色，最新的在最后。 */
  customColors: string[]
  /** 编辑条被拖到哪（相对图的绘图区左上角，像素）；null 是还没拖过，在绘图区上方正中。所有图共用一个位置（OpenTrader 也是一个）。 */
  barPos: { left: number; top: number } | null
  /** 收藏条被拖到哪（相对绘图区左上角，像素）；null 是还没拖过，在默认位置（左上）。所有图共用。 */
  favoritesPos: { left: number; top: number } | null
  /** 收藏条竖着放（#912）。 */
  favoritesVertical: boolean
}

export type DrawingToolAction =
  | { type: 'addCustomColor'; color: string }
  | { type: 'setBarPos'; pos: { left: number; top: number } }
  | { type: 'setFavoritesPos'; pos: { left: number; top: number } }
  | { type: 'setFavoritesVertical'; vertical: boolean }
  | { type: 'saveTemplate'; kind: string; template: DrawingTemplate }
  | { type: 'deleteTemplate'; kind: string; name: string }
  | { type: 'saveKindDefault'; kind: string; style: DrawingStyle }
  | { type: 'clearKindDefault'; kind: string }

export const EMPTY_DRAWING_TOOLS: DrawingToolPrefs = {
  customColors: [],
  barPos: null,
  favoritesPos: null,
  favoritesVertical: false,
  templates: {},
  kindDefaults: {},
}

const HEX = /^#[0-9a-f]{6}$/i

const decodePos = (value: unknown): DrawingToolPrefs['barPos'] => {
  const pos = value as { left?: unknown; top?: unknown } | null | undefined
  return typeof pos?.left === 'number' && typeof pos.top === 'number' && Number.isFinite(pos.left + pos.top)
    ? { left: Math.round(pos.left), top: Math.round(pos.top) }
    : null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const byName = (a: DrawingTemplate, b: DrawingTemplate) => a.name.localeCompare(b.name, undefined, { numeric: true })

function decodeTemplates(value: unknown): DrawingToolPrefs['templates'] {
  const out: DrawingToolPrefs['templates'] = {}
  if (!isRecord(value)) return out
  for (const [kind, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue
    const items = list
      .filter(
        (item): item is DrawingTemplate =>
          isRecord(item) && typeof item.name === 'string' && item.name !== '' && isRecord(item.style),
      )
      .map((item) => ({
        name: item.name.slice(0, MAX_TEMPLATE_NAME),
        style: item.style,
        ...(typeof item.text === 'string' ? { text: item.text } : {}),
      }))
    if (items.length > 0) out[kind] = items.slice(0, MAX_TEMPLATES_PER_KIND).sort(byName)
  }
  return out
}

function decodeKindDefaults(value: unknown): DrawingToolPrefs['kindDefaults'] {
  const out: DrawingToolPrefs['kindDefaults'] = {}
  if (!isRecord(value)) return out
  for (const [kind, style] of Object.entries(value)) if (isRecord(style)) out[kind] = style as DrawingStyle
  return out
}

/** 从存储读回来：不合法的项丢掉。 */
export function decodeDrawingTools(value: unknown): DrawingToolPrefs {
  const raw = (value ?? {}) as Partial<DrawingToolPrefs>
  const colors = Array.isArray(raw.customColors) ? raw.customColors : []
  return {
    customColors: colors
      .filter((color): color is string => typeof color === 'string' && HEX.test(color))
      .map((color) => color.toUpperCase())
      .slice(-MAX_CUSTOM_COLORS),
    barPos: decodePos(raw.barPos),
    favoritesPos: decodePos(raw.favoritesPos),
    favoritesVertical: raw.favoritesVertical === true,
    templates: decodeTemplates(raw.templates),
    kindDefaults: decodeKindDefaults(raw.kindDefaults),
  }
}

/** 改一项；没变就原样返回（调用方据此判断要不要存）。 */
export function applyDrawingToolAction(prefs: DrawingToolPrefs, action: DrawingToolAction): DrawingToolPrefs {
  switch (action.type) {
    case 'addCustomColor': {
      if (!HEX.test(action.color)) return prefs
      const color = action.color.toUpperCase()
      if (prefs.customColors.at(-1) === color) return prefs
      return {
        ...prefs,
        customColors: [...prefs.customColors.filter((item) => item !== color), color].slice(-MAX_CUSTOM_COLORS),
      }
    }
    case 'setBarPos': {
      const pos = decodePos(action.pos)
      if (!pos || (pos.left === prefs.barPos?.left && pos.top === prefs.barPos.top)) return prefs
      return { ...prefs, barPos: pos }
    }
    case 'setFavoritesPos': {
      const pos = decodePos(action.pos)
      if (!pos || (pos.left === prefs.favoritesPos?.left && pos.top === prefs.favoritesPos.top)) return prefs
      return { ...prefs, favoritesPos: pos }
    }
    case 'setFavoritesVertical':
      return action.vertical === prefs.favoritesVertical ? prefs : { ...prefs, favoritesVertical: action.vertical }
    case 'saveTemplate': {
      const name = action.template.name.trim().slice(0, MAX_TEMPLATE_NAME)
      if (name === '') return prefs
      const others = (prefs.templates[action.kind] ?? []).filter((item) => item.name !== name)
      if (others.length >= MAX_TEMPLATES_PER_KIND) return prefs
      const { text, style } = action.template
      const saved: DrawingTemplate = { name, style: { ...style }, ...(text !== undefined ? { text } : {}) }
      return { ...prefs, templates: { ...prefs.templates, [action.kind]: [...others, saved].sort(byName) } }
    }
    case 'deleteTemplate': {
      const list = prefs.templates[action.kind] ?? []
      const rest = list.filter((item) => item.name !== action.name)
      if (rest.length === list.length) return prefs
      const templates = { ...prefs.templates }
      if (rest.length === 0) delete templates[action.kind]
      else templates[action.kind] = rest
      return { ...prefs, templates }
    }
    case 'saveKindDefault': {
      // 文字内容不进默认样式。
      const { text: _text, ...style } = action.style
      return { ...prefs, kindDefaults: { ...prefs.kindDefaults, [action.kind]: style as DrawingStyle } }
    }
    case 'clearKindDefault': {
      if (!(action.kind in prefs.kindDefaults)) return prefs
      const kindDefaults = { ...prefs.kindDefaults }
      delete kindDefaults[action.kind]
      return { ...prefs, kindDefaults }
    }
  }
}

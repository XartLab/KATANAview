// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/ColorPanel.tsx（自定义颜色）改写，取自 28b5ede（2026-10-22）。
// 改动：OpenTrader 存在它自己的 kv 里；这里存进个人偏好（跟账户走，所有工作区、所有图共用），修改只经 DrawingToolAction。

/** 自定义颜色最多存几个（OpenTrader 的 MAX_CUSTOM）。 */
export const MAX_CUSTOM_COLORS = 20

export type DrawingToolPrefs = {
  /** 颜色面板里「+」加的自定义颜色，最新的在最后。 */
  customColors: string[]
  /** 编辑条被拖到哪（相对图的绘图区左上角，像素）；null 是还没拖过，在绘图区上方正中。所有图共用一个位置（OpenTrader 也是一个）。 */
  barPos: { left: number; top: number } | null
}

export type DrawingToolAction =
  | { type: 'addCustomColor'; color: string }
  | { type: 'setBarPos'; pos: { left: number; top: number } }

export const EMPTY_DRAWING_TOOLS: DrawingToolPrefs = { customColors: [], barPos: null }

const HEX = /^#[0-9a-f]{6}$/i

const decodePos = (value: unknown): DrawingToolPrefs['barPos'] => {
  const pos = value as { left?: unknown; top?: unknown } | null | undefined
  return typeof pos?.left === 'number' && typeof pos.top === 'number' && Number.isFinite(pos.left + pos.top)
    ? { left: Math.round(pos.left), top: Math.round(pos.top) }
    : null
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
  }
}

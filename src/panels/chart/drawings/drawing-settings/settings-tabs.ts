// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/SettingsDialog.tsx 的 dialogTabs 与初始页改写，取自 28b5ede（2026-10-22）。
// 照抄：页的次序「输入 / 样式 / 文字 / 坐标 / 可见性」，一页有内容才出：样式页不给文字类三种和固定颜色的表情、贴纸，文字页只给有文字的工具，
// 坐标页不给没有可编辑坐标的工具和锚定在窗格上的绘图；打开时落在指定的页，指定的页这个工具没有就落在样式页，再不行就第一页。
// 改动：从对话框里抽成纯函数，好单测。

import type { Drawing } from '@katanaview/chart'
import { isIconGlyph } from '../../appearance/toolbar-groups'
import { INPUTS_KINDS, NO_COORDINATES_KINDS, NO_STYLE_KINDS, TEXT_KINDS, type Tab } from './kind-config'

/** 这个绘图的设置窗有哪几页，按页的次序。 */
export function settingsTabs(drawing: Drawing): Tab[] {
  const kind = drawing.kind
  const tabs: Tab[] = []
  if (INPUTS_KINDS.has(kind)) tabs.push('Inputs')
  // 表情和贴纸的颜色是固定的，没有样式页；图标字形有「颜色」一行。
  const fixedGlyph = kind === 'font-icon' && !isIconGlyph(drawing)
  if (!NO_STYLE_KINDS.has(kind) && !fixedGlyph) tabs.push('Style')
  if (TEXT_KINDS.has(kind)) tabs.push('Text')
  // 锚定的绘图（跟窗格位置走的文字、图钉、表格）没有可编辑的坐标。
  if (!NO_COORDINATES_KINDS.has(kind) && !drawing.anchored) tabs.push('Coordinates')
  tabs.push('Visibility')
  return tabs
}

/** 打开时落在哪一页。 */
export function firstTab(tabs: readonly Tab[], wanted?: Tab): Tab {
  if (wanted && tabs.includes(wanted)) return wanted
  return tabs.includes('Style') ? 'Style' : tabs[0]
}

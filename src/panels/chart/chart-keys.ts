// SPDX-License-Identifier: AGPL-3.0-only
import type { HotkeyId } from '../../hotkeys/hotkey-table'
import { matchHotkey, type HotkeyPlatform, type KeyEventLike } from '../../hotkeys/match'
import type { PanelContext } from '../kit/types'
import { chooseChartType, chooseFootprint, CHART_TYPE_PREFIX, FOOTPRINT_PRESETS } from './shared'

// 图型与足迹内容的快捷键（照 ATAS X，2026-10-10 在 ATAS X 里读，记在 #221）：Shift + 字母切图型，Alt + 字母切到 Footprint 并改内容。
// 键在快捷键表里（src/hotkeys，动作 ID `chart.type.*` / `chart.footprint.*`），菜单上标的键读同一张表；ATAS 跟浏览器冲突的 Ctrl 组合不用。

export type ChartModeKey =
  | { type: 'chartType'; id: string }
  | { type: 'footprint'; preset: (typeof FOOTPRINT_PRESETS)[number] }

/** 快捷键表里的一个图表动作是不是图型 / 足迹内容的键；不是是 null。 */
export function chartModeOf(action: HotkeyId | null): ChartModeKey | null {
  if (action === null) return null
  if (action.startsWith(CHART_TYPE_PREFIX)) return { type: 'chartType', id: action.slice(CHART_TYPE_PREFIX.length) }
  const preset = FOOTPRINT_PRESETS.find((item) => item.hotkey === action)
  return preset ? { type: 'footprint', preset } : null
}

/** 这次按键是不是图型 / 足迹内容的键；不是是 null。 */
export const chartModeKey = (event: KeyEventLike, platform?: HotkeyPlatform): ChartModeKey | null =>
  chartModeOf(matchHotkey(event, ['chart'], platform))

/** 照键做事：走面板自己的 set 通道（跟菜单点选一样）。 */
export function runChartModeKey(ctx: PanelContext, key: ChartModeKey) {
  if (key.type === 'chartType') chooseChartType(ctx, key.id)
  else chooseFootprint(ctx, key.preset)
}

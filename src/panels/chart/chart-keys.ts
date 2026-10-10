import type { PanelContext } from '../kit/types'
import { CHART_TYPE_KEYS, chooseChartType, chooseFootprint, FOOTPRINT_PRESETS } from './shared'

// 图型与足迹内容的快捷键（照 ATAS X，2026-10-10 在 ATAS X 里读，记在 #221）：Shift + 字母切图型，Alt + 字母切到 Footprint 并改内容。
// 键与菜单上标的键是同一张表（shared.ts 的 CHART_TYPE_KEYS、FOOTPRINT_PRESETS）；ATAS 跟浏览器冲突的 Ctrl 组合不用。

/** 按键事件里这里用到的几项（浏览器的键盘事件和测试里手写的都行）。 */
export type ChartKeyEvent = { code: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }

export type ChartModeKey =
  | { type: 'chartType'; id: string }
  | { type: 'footprint'; preset: (typeof FOOTPRINT_PRESETS)[number] }

/** 这次按键是不是图型 / 足迹内容的键；不是是 null。按 event.code 认，不随键盘布局和 Alt 组出的字符变。 */
export function chartModeKey(event: ChartKeyEvent): ChartModeKey | null {
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1]
  if (!letter || event.ctrlKey || event.metaKey || event.shiftKey === event.altKey) return null
  const combo = `${event.shiftKey ? 'Shift' : 'Alt'}+${letter}`
  const id = Object.keys(CHART_TYPE_KEYS).find((key) => CHART_TYPE_KEYS[key] === combo)
  if (id) return { type: 'chartType', id }
  const preset = FOOTPRINT_PRESETS.find((item) => item.keys === combo)
  return preset ? { type: 'footprint', preset } : null
}

/** 照键做事：走面板自己的 set 通道（跟菜单点选一样）。 */
export function runChartModeKey(ctx: PanelContext, key: ChartModeKey) {
  if (key.type === 'chartType') chooseChartType(ctx, key.id)
  else chooseFootprint(ctx, key.preset)
}

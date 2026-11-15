// SPDX-License-Identifier: AGPL-3.0-only
import { conditionKind, type PriceAlert } from '@katanaview/alerts'
import type { PanelInstance } from './types'

// 同品种的价位（#741）：给市场深度的价格列用的只读读数。ATAS 8.0.15 起图上的水平线等能显示在 Smart DOM 里（[CL-15]）；
// 这里只做两类都是纯价格、没有时间维度的：
//   1. 同品种、还在生效（未触发、未停、未过期）的价格告警：价位类取价位，通道类取下沿与上沿；移动类按窗口里的涨跌幅判，不是一个价，不画。
//   2. 同一工作区里任何图表上、同品种的水平线与水平射线（隐藏的不算）。画图按品种存在每张图上（PanelInstance.drawings），
//      画图同步打开时也是写进范围里每张图自己那一份（同一个 id，workspace/model.ts 的 writeDrawings），所以读当前工作区的图就够了；
//      同一个 id 只算一次，不然同步的那条线在每张图上各数一次，标签成了「支撑 · 支撑」。不同 id 恰好同价的照样各算一条。
// 面板之间不互相引入（AGENTS.md 代码规则）：市场深度经宿主的工作区状态读，不碰图表面板的代码。

export type SymbolLevel = {
  price: number
  kind: 'alert' | 'drawing'
  /** 画图自己的文字（没有是 null）；告警的标签由界面按语言写。 */
  text: string | null
  /** 画图自己的颜色；告警是 null（用告警色）。 */
  color: string | null
}

const HORIZONTAL = new Set(['horizontal-line', 'horizontal-ray'])

/** symbol 的生效告警与 widgets 里图表上的水平线、水平射线，按价格从高到低。 */
export function symbolLevels(
  symbol: string | null,
  alerts: readonly PriceAlert[],
  widgets: readonly PanelInstance[],
): SymbolLevel[] {
  if (!symbol) return []
  const levels: SymbolLevel[] = []
  for (const alert of alerts) {
    if (alert.symbol !== symbol || alert.status !== 'active') continue
    const kind = conditionKind(alert.condition)
    if (kind === 'move') continue
    levels.push({ price: alert.price, kind: 'alert', text: null, color: null })
    if (kind === 'channel' && alert.upper !== null)
      levels.push({ price: alert.upper, kind: 'alert', text: null, color: null })
  }
  const seen = new Set<string>()
  for (const widget of widgets) {
    if (widget.kind !== 'chart') continue
    for (const drawing of widget.drawings?.[symbol] ?? []) {
      if (!HORIZONTAL.has(drawing.kind) || drawing.hidden || seen.has(drawing.id)) continue
      seen.add(drawing.id)
      const price = drawing.points[0]?.price
      if (typeof price !== 'number' || !Number.isFinite(price)) continue
      const text = drawing.text?.trim() || null
      levels.push({ price, kind: 'drawing', text, color: drawing.style.color })
    }
  }
  return levels.filter((level) => Number.isFinite(level.price)).sort((a, b) => b.price - a.price)
}

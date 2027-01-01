// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Drawing } from '@katanaview/chart'
import type { ChartObjectRow } from '../kit/drawing/chart-objects'
import type { Layer } from '../kit/types'
import { isCompare } from './appearance/compare'
import { ALL_DRAWING_TOOLS } from './drawings/drawings'
import { indicatorDef, placementName } from './indicators/indicators'

// 这张图的对象树行（照 TradingView Object tree）：数据源 · 比较的品种 · 指标 · 绘图。图表算好名字登记到 kit/chart-objects，
// 对象树面板和图表自己的对象树对话框都画它。

/** 绘图在列表里的名字：用户起过名的用它，否则照 TradingView 用工具名。 */
export function drawingName(drawing: Drawing): string {
  if (drawing.name) return drawing.name
  if (drawing.kind === 'font-icon') return t`图标与表情`
  return ALL_DRAWING_TOOLS.find((tool) => tool.kind === drawing.kind)?.name ?? drawing.kind
}

/** timeframe：周期的写法（shared.ts 的 timeframeLabel）。 */
export function objectRows(
  symbol: string | null,
  timeframe: string,
  layers: readonly Layer[],
  drawings: readonly Drawing[],
): ChartObjectRow[] {
  const source: ChartObjectRow = {
    id: 'source',
    section: 'source',
    name: symbol ?? t`未选品种`,
    note: timeframe,
    hidden: false,
    locked: false,
  }
  const compares = layers.filter(isCompare).map((layer): ChartObjectRow => ({
    id: layer.id,
    section: 'compare',
    name: String(layer.params?.symbol ?? ''),
    ...(layer.params?.axis === 'pane' ? { paneId: layer.id } : {}),
    note:
      layer.params?.axis === 'pane'
        ? placementName('pane')
        : layer.params?.axis === 'new'
          ? t`新价格坐标轴`
          : t`主图价格轴`,
    hidden: layer.hidden,
    locked: false,
  }))
  const indicators = layers
    .filter((layer) => !isCompare(layer))
    .map((layer): ChartObjectRow => {
      const def = indicatorDef(layer.ref)
      return {
        id: layer.id,
        section: 'indicator',
        name: def?.name ?? layer.ref,
        ...(def?.placement === 'pane' ? { paneId: layer.id } : {}),
        note: def ? placementName(def.placement) : undefined,
        hidden: layer.hidden,
        locked: false,
      }
    })
  const drawn = drawings.map((drawing): ChartObjectRow => ({
    id: drawing.id,
    section: 'drawing',
    name: drawingName(drawing),
    hidden: drawing.hidden === true,
    locked: drawing.locked === true,
    ...(drawing.group !== undefined ? { group: drawing.group } : {}),
  }))
  return [source, ...compares, ...indicators, ...drawn]
}

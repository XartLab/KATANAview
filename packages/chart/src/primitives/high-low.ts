// SPDX-License-Identifier: AGPL-3.0-only
import { visibleExtremes, type Extreme } from '../model/maxima'
import { chartLabel } from '../model/labels'
import type { ChartOptions } from '../model/types'
import { strokeRow } from '../render/canvas'
import { hasLabel, hasLine } from '../render/frame'
import type { ChartPrimitive } from './primitive'

// 内置可画层：价格轴最高 / 最低。

const extremeColor = (options: ChartOptions, point: Extreme) =>
  options.colors.highLow ?? (point.type === 'high' ? options.colors.up : options.colors.down)

/** 可见范围的最高 / 最低价（照 TradingView「高低价标签 / 线」）：横虚线与带名字的价格轴标签，颜色是 `colors.highLow`，没给时最高涨色、最低跌色。 */
export function highLowPrimitive(): ChartPrimitive {
  return {
    draw(scope) {
      if (!hasLine(scope.options.highLow)) return
      for (const point of visibleExtremes(scope.bars, scope.visible.from, scope.visible.to))
        strokeRow(scope.ctx, scope.dpr, scope.width, scope.y(point.price), extremeColor(scope.options, point))
    },
    axisLabels(scope) {
      if (!hasLabel(scope.options.highLow)) return []
      return visibleExtremes(scope.bars, scope.visible.from, scope.visible.to).map((point) => ({
        price: point.price,
        text: scope.format(point.price),
        title: chartLabel(scope.options.localization.labels, point.type === 'high' ? 'line.high' : 'line.low'),
        background: extremeColor(scope.options, point),
      }))
    },
  }
}

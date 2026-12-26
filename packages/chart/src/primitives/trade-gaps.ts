// SPDX-License-Identifier: AGPL-3.0-only
import { strokeColumn } from '../render/canvas'
import type { ChartPrimitive } from './primitive'

// 内置可画层：中间缺了一段成交（Bar.gapAfter，#1786）的地方画一条竖线。柱按次序一根挨一根地排，不画出来两边看着就是连着的。
// 主图和各副图都画，在 K 线下面；没有缺口的图什么也不画，所以没有开关。

export function tradeGapsPrimitive(): ChartPrimitive {
  return {
    pane: 'all',
    layer: 'bottom',
    draw(scope) {
      const { bars, visible, options } = scope
      for (let index = Math.max(0, visible.from - 1); index <= visible.to && index < bars.length - 1; index++)
        if (bars[index].gapAfter)
          strokeColumn(scope.ctx, scope.dpr, scope.height, scope.x(index + 0.5), options.colors.text)
    },
  }
}

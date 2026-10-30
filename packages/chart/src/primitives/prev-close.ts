// SPDX-License-Identifier: AGPL-3.0-only
import { chartLabel } from '../model/labels'
import { previousDayClose } from '../model/session'
import { strokeRow } from '../render/canvas'
import { hasLabel, hasLine } from '../render/frame'
import type { ChartPrimitive, PrimitiveScope } from './primitive'

// 内置可画层：昨收（照 TradingView 价格轴设置里的 Previous day close price，标签与线各自能开；2026-10-15 读自对齐表第 4.26 行与
// 第 5 节「Labels / Lines」，帮助页这次没能打开，线型与颜色待核对）。一天按 UTC 0 点切（model/session.ts，交易所日历 #193 之前），
// 取最新一根「昨天」的收盘价；没有昨天（第一天、3 日以上周期）不画。

const PREV_CLOSE = (scope: PrimitiveScope) =>
  previousDayClose(scope.bars, scope.bars.length - 1, scope.options.intervalMs, scope.options.dayBars)

export function prevClosePrimitive(): ChartPrimitive {
  return {
    draw(scope) {
      if (!hasLine(scope.options.prevClose)) return
      const price = PREV_CLOSE(scope)
      if (price !== null) strokeRow(scope.ctx, scope.dpr, scope.width, scope.y(price), scope.options.colors.prevClose)
    },
    axisLabels(scope) {
      if (!hasLabel(scope.options.prevClose)) return []
      const price = PREV_CLOSE(scope)
      if (price === null) return []
      return [
        {
          price,
          text: scope.format(price),
          title: chartLabel(scope.options.localization.labels, 'line.prevClose'),
          background: scope.options.colors.prevClose,
        },
      ]
    },
  }
}

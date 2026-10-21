// SPDX-License-Identifier: AGPL-3.0-only
import { DAY_MS, dayBreakIndices } from '../model/session'
import { strokeColumn } from '../render/canvas'
import type { ChartPrimitive } from './primitive'

// 内置可画层：时段分隔线（照 TradingView 的 Events › Session breaks：日内周期每个日界一条竖线；2026-10-15 读自对齐表第 4.62 行，
// 帮助页 https://www.tradingview.com/support/solutions/43000762935/ 这次没能打开，样式「细虚线、蓝色」待核对；
// 设置页 https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ 2026-10-15 没写它默认开还是关，所以面板里默认关，待核对）。
// 日界按 UTC 0 点切（model/session.ts，交易所日历 #193 之前）。画在 K 线下面（bottom 层），主图和各副图都画；日线及以上不画。

export function sessionBreaksPrimitive(): ChartPrimitive {
  return {
    pane: 'all',
    layer: 'bottom',
    draw(scope) {
      const { options } = scope
      if (!options.sessionBreaks || (options.intervalMs !== null && options.intervalMs >= DAY_MS)) return
      for (const index of dayBreakIndices(scope.bars, scope.visible.from, scope.visible.to))
        strokeColumn(scope.ctx, scope.dpr, scope.height, scope.x(index - 0.5), options.colors.sessionBreak)
    },
  }
}

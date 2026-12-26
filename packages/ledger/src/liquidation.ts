// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec } from './num.ts'

// 强平距离只在这里算：网关算模拟盘的快照、服务收 OKX 的仓位回报都用它，界面只显示。

/** 离强平线多近：10% 以内提示、5% 以内警示（KatanaUI PositionsTable 的默认 liquidationWarnPct = 10，警示是它的一半）；reached 已经到了。 */
export type LiquidationLevel = 'none' | 'warn' | 'danger' | 'reached'
export const LIQUIDATION_WARN_PCT = 10

/** 强平距离：现在的价离强平价还有百分之几、差多少钱；到了或过了是 0。界面只写这里算好的数。 */
export function liquidationDistance(at: {
  long: boolean
  mark: string | null
  liquidationPrice: string | null
  reached?: boolean
}): { distancePercent: string | null; distanceGap: string | null; level: LiquidationLevel } {
  const over = { distancePercent: '0', distanceGap: '0', level: 'reached' as const }
  if (at.reached) return over
  if (at.mark === null || at.liquidationPrice === null || !dec(at.mark).gt(0) || !dec(at.liquidationPrice).gt(0))
    return { distancePercent: null, distanceGap: null, level: 'none' }
  const mark = dec(at.mark)
  const gap = mark.minus(dec(at.liquidationPrice)).times(at.long ? 1 : -1)
  if (gap.lte(0)) return over
  const percent = gap.div(mark).times(100)
  return {
    distancePercent: canon(percent.decimalPlaces(4)),
    distanceGap: canon(gap),
    level: percent.lte(LIQUIDATION_WARN_PCT / 2) ? 'danger' : percent.lte(LIQUIDATION_WARN_PCT) ? 'warn' : 'none',
  }
}

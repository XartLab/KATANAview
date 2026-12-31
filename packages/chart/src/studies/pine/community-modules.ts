// SPDX-License-Identifier: AGPL-3.0-only
import * as pivotTrendlinesWithBreaks from './vendor/community/pivot-trendlines-with-breaks'
import * as supportResistanceDynamic from './vendor/community/support-resistance-dynamic'
import * as breakoutFinder from './vendor/community/breakout-finder'
import * as pivotPointsHighLowMultiTimeFrame from './vendor/community/pivot-points-high-low-multi-time-frame'
import * as marketStructureByLeviathan from './vendor/community/market-structure-by-leviathan'
import * as orderBlockFinder from './vendor/community/order-block-finder'
import * as doubleZigZagWithHhll from './vendor/community/double-zig-zag-with-hhll'
import * as rsiSwingIndicatorV2 from './vendor/community/rsi-swing-indicator-v2'
import * as trendlineBreakoutsWithTargets from './vendor/community/trendline-breakouts-with-targets'
import * as breakoutBoxes from './vendor/community/breakout-boxes'
import type { PineModule } from './adapter'
import type { CommunityId } from './community'

// 社区指标的算法本体：单独一块，第一次算到才下载（见 ./community.ts），不进首屏。
export const COMMUNITY_MODULES: Record<CommunityId, PineModule> = {
  'pivot-trendlines-with-breaks': pivotTrendlinesWithBreaks,
  'support-resistance-dynamic': supportResistanceDynamic,
  'breakout-finder': breakoutFinder,
  'pivot-points-high-low-multi-time-frame': pivotPointsHighLowMultiTimeFrame,
  'market-structure-by-leviathan': marketStructureByLeviathan,
  'order-block-finder': orderBlockFinder,
  'double-zig-zag-with-hhll': doubleZigZagWithHhll,
  'rsi-swing-indicator-v2': rsiSwingIndicatorV2,
  'trendline-breakouts-with-targets': trendlineBreakoutsWithTargets,
  'breakout-boxes': breakoutBoxes,
}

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

// 从 lightweight-charts-indicators 搬来的社区指标（TradingView 公开脚本的移植），只收文件头写明许可与 AGPL 兼容的
// （MPL-2.0、GPL-3.0、MIT）；没写许可、CC、查不到原脚本的不收。名字是原脚本名，各语言界面都照写。

export const PINE_COMMUNITY = [
  {
    id: 'pivot-trendlines-with-breaks',
    title: 'Pivot Trendlines with Breaks [HG]',
    short: 'PivotTL',
    module: pivotTrendlinesWithBreaks,
  },
  {
    id: 'support-resistance-dynamic',
    title: 'Support Resistance - Dynamic',
    short: 'SRD',
    module: supportResistanceDynamic,
  },
  { id: 'breakout-finder', title: 'Breakout Finder', short: 'Breakout', module: breakoutFinder },
  {
    id: 'pivot-points-high-low-multi-time-frame',
    title: 'Pivot Points High Low Multi Time Frame',
    short: 'PivotHL MTF',
    module: pivotPointsHighLowMultiTimeFrame,
  },
  {
    id: 'market-structure-by-leviathan',
    title: 'Market Structure - By Leviathan',
    short: 'Structure',
    module: marketStructureByLeviathan,
  },
  { id: 'order-block-finder', title: 'Order Block Finder', short: 'OBF', module: orderBlockFinder },
  { id: 'double-zig-zag-with-hhll', title: 'Double Zig Zag with HHLL', short: 'DZZ', module: doubleZigZagWithHhll },
  { id: 'rsi-swing-indicator-v2', title: 'RSI Swing Indicator', short: 'RSI Swing', module: rsiSwingIndicatorV2 },
  {
    id: 'trendline-breakouts-with-targets',
    title: 'Trendline Breakouts With Targets [ Chartprime ]',
    short: 'TL Targets',
    module: trendlineBreakoutsWithTargets,
  },
  { id: 'breakout-boxes', title: 'Breakout Boxes [ChartPrime]', short: 'BoBoxes', module: breakoutBoxes },
] as const

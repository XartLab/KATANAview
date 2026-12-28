// SPDX-License-Identifier: AGPL-3.0-only
import { useSettingsOnDoubleClick } from './appearance/use-settings-on-double-click'
import type { ChartFeatureEnv } from './feature-env'
import { useBidAsk } from './hud/bid-ask'
import { useBookHeat } from './hud/book-heat'
import { useLegendBox } from './hud/legend-box'
import { useStudyMarket } from './indicators/use-study-market'
import { useIntradayWindow } from './intraday/use-intraday-window'
import { useReplayClock } from './replay/use-replay-clock'
import { useReplayLine } from './replay/use-replay-line'
import { useShowRange } from './timeframe/use-show-range'
import { useAlertLines } from './trade/use-alert-lines'
import { useLimitLines } from './trade/use-limit-lines'
import { useTradeDayPick } from './trade/use-trade-day-pick'
import { useGroupSync } from './use-group-sync'
import { usePrevCloseBase } from './use-prev-close-base'

/**
 * 图表面板挂在图上的功能钩子，一行一个、按函数名字母序（features.test.ts 读源码查）：两个 PR 各加一个功能时落在不同行，
 * git 不把它们算成同一块。这些钩子的 effect 互不依赖先后；有依赖的（useDrawings 的返回值、绘图层要先于回放线挂上）留在 LiveChart.tsx。
 * 不做成数组里循环调：钩子的调用顺序要写死。
 */
export function useChartFeatures(env: ChartFeatureEnv) {
  useAlertLines(env)
  useBidAsk(env)
  useBookHeat(env)
  useGroupSync(env)
  useIntradayWindow(env)
  useLegendBox(env)
  useLimitLines(env)
  usePrevCloseBase(env)
  useReplayClock(env)
  useReplayLine(env)
  useSettingsOnDoubleClick(env)
  useShowRange(env)
  useStudyMarket(env)
  useTradeDayPick(env)
}

// SPDX-License-Identifier: AGPL-3.0-only
import { useBidAsk } from './bid-ask'
import type { ChartFeatureEnv } from './feature-env'
import { useLegendBox } from './legend-box'
import { useAlertLines } from './use-alert-lines'
import { useGroupSync } from './use-group-sync'
import { useIntradayWindow } from './use-intraday-window'
import { useLimitLines } from './use-limit-lines'
import { usePrevCloseBase } from './use-prev-close-base'
import { useReplayClock } from './use-replay-clock'
import { useReplayLine } from './use-replay-line'
import { useSettingsOnDoubleClick } from './use-settings-on-double-click'
import { useShowRange } from './use-show-range'
import { useStudyMarket } from './use-study-market'
import { useTradeDayPick } from './use-trade-day-pick'

/**
 * 图表面板挂在图上的功能钩子，一行一个、按函数名字母序（features.test.ts 读源码查）：两个 PR 各加一个功能时落在不同行，
 * git 不把它们算成同一块。这些钩子的 effect 互不依赖先后；有依赖的（useDrawings 的返回值、绘图层要先于回放线挂上）留在 LiveChart.tsx。
 * 不做成数组里循环调：钩子的调用顺序要写死。
 */
export function useChartFeatures(env: ChartFeatureEnv) {
  useAlertLines(env)
  useBidAsk(env)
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

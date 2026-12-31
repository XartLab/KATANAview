// SPDX-License-Identifier: AGPL-3.0-only
// 内置指标的计算只有图表包那一份；服务不能直接依赖图表包，从这里取（跟 wire/order-tally.ts 一个办法，依赖规则 market-chart-types-only）。
export {
  computeWatchSeries,
  linePrices,
  loadCommunityStudies,
  studyAhead,
  studyDef,
  watchBlock,
} from '@katanaview/chart/studies'

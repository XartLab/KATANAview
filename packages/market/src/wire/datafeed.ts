// SPDX-License-Identifier: AGPL-3.0-only
// 数据源接口的类型（图表包的 Datafeed）：服务里写数据源适配器时只经市场包的出口引用它们，服务不直接依赖图表包（依赖规则 service-standalone）。
export type {
  Bar,
  BarsRequest,
  Datafeed,
  DepthLevel,
  DepthSnapshot,
  DepthUpdate,
  FeedStatusListener,
  PriceVolume,
  RecordedBars,
  Trade,
  TradeCoverage,
  TradeEdge,
  TradesRequest,
} from '@katanaview/chart/datafeed'

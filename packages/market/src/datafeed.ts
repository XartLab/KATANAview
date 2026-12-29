// SPDX-License-Identifier: AGPL-3.0-only
// 数据源实现（本机服务里的交易所连接器）要用的行情类型：从图表包的 Datafeed 约定转出，服务不直接依赖图表包（依赖规则 service-standalone）。
export type {
  Bar,
  BarsRequest,
  DepthLevel,
  DepthUpdate,
  Liquidation,
  OfflineData,
  Trade,
  TradesRequest,
} from '@katanaview/chart/datafeed'

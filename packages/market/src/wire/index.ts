// SPDX-License-Identifier: AGPL-3.0-only
// 线上约定的出口（@katanaview/market/wire）：前端与本机服务共用，只有类型、校验与纯函数，不碰 Node 也不碰 DOM。
export * from './message.ts'
export * from './protocol.ts'
export * from './account.ts'
export * from './dataset.ts'
export * from './cn/pools.ts'
export * from './cn/dragon-tiger.ts'
export * from './cn/market.ts'
export * from './cn/derived.ts'
export * from './cn/themes.ts'
export * from './cn/changes.ts'
export * from './cn/boards.ts'
export * from './cn/flows.ts'
export * from './cn/attention.ts'
export * from './cn/intraday.ts'
export * from './cn/premarket.ts'
export * from './cn/history.ts'
export * from './cn/datasets.ts'
export * from './macro.ts'
export * from './crypto.ts'
export * from './us.ts'
export * from './clock.ts'
export type { Directory, RemoteSource, ServedFeed, ServedSource, ServedStatusListener, SourceOf } from './source.ts'
export * from './link.ts'
export * from './remote.ts'
export * from './serve.ts'
export * from './trade-columns.ts'
export * from './trading.ts'
export * from './engine-budget.ts'
export * from './engine-orders.ts'
export * from './engine-params.ts'
export * from './engine.ts'
export * from './memory-link.ts'
// 数据接口标准 v1（决策记录 0044）：DBN schema 体系的记录定义、数据源接口、JSON Schema。
export * from './standard/index.ts'
// 数据源接口的类型（图表包的 Datafeed）：服务里写数据源适配器时只经市场包的出口引用它们，服务不直接依赖图表包（依赖规则 service-standalone）。
export type {
  Bar,
  BarsRequest,
  Datafeed,
  DepthLevel,
  DepthUpdate,
  FeedStatusListener,
  Trade,
  TradesRequest,
} from '@katanaview/chart/datafeed'

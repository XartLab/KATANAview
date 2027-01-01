// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/execution 的出口（决策记录 0029）：下单网关、全局交易锁、风险限额、保证金。
// 场所（replay-venue.ts）、撮合（matching.ts）、风控模块（risk-guard.ts）与风控存储（risk/store.ts）不在出口里：只有 gateway.ts 能引入场所与风控模块，
// 只有 risk-guard.ts 能引入风控存储（决策记录 0016、0021）。
// 场所接口的类型（Venue 等）也不出：包外只认下单请求、结果与回放来源这几个。
// test-port.ts 是测试用的回放来源，走 @katanaview/execution/testing，产品代码不许引入。
export * from './classify.ts'
export * from './gateway.ts'
export * from './margin.ts'
export * from './margin-rules.ts'
export * from './risk/actions.ts'
export * from './risk/evaluate.ts'
export * from './risk/metrics.ts'
export * from './risk/relax.ts'
export * from './risk/types.ts'
export type {
  GatewayResult,
  Message,
  OrderRequest,
  RawBar,
  RawPrint,
  RejectCode,
  ReplayFeedState,
  ReplayFidelity,
  ReplayPort,
  VenueQuote,
} from './types.ts'
export * from './engine-feed.ts'
export * from './venue-reports.ts'
export type { LimitUpApproval } from './limit-up-intake.ts'
export { clientOrderIdOf } from './client-order-id.ts'
export { PAPER_DEFAULTS } from './paper-defaults.ts'
export { isUnread, type FillAudit } from './fill-audit.ts'
export { EXIT_REPLACEMENTS_KEY, pendingReplacementOrderIds } from './venue-exits.ts'

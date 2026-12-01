// SPDX-License-Identifier: AGPL-3.0-only
// 数据接口一致性审计的出口（@katanaview/market/conformance，决策记录 0044、0046）：去问一个 DataSource、按标准逐条检查记录，
// 不引测试框架。只给本仓库的体检命令（packages/service/src/data-check）用，不进发布的包（package.json 的 files 排除 src/conformance，publishConfig 没有这个出口）。
export {
  auditHistoryReport,
  type ConformanceNote,
  type ConformanceRig,
  type HistoryCase,
  type HistoryReport,
} from './test-audit.ts'
export { canonicalJson, type Violation } from './test-invariants.ts'
// 用户的源（#2258）：准入时服务按它们逐项去问、检查。
export {
  auditCapabilities,
  auditHistory,
  auditLiveRecords,
  auditLiveSettled,
  type ConformanceSubject,
  type LiveCase,
} from './test-audit.ts'

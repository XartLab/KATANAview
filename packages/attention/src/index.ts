// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/attention 的出口（决策记录 0057、#2209）：注意力路由的纯核心，不碰 DOM、浏览器存储、Node，浏览器与本机服务加载同一份。
// 第 1 步只有这个包：打分（decide）、预算对偶（observeInterrupt、stepBudget）、处理概率的计数与一键反馈（observeOutcome、nudge）、
// 决策日志行（logRow）。接服务路由与前端是第 2 步。
export { ACTIVITIES, CHANNELS, SESSIONS, TIERS } from './types.ts'
export type * from './types.ts'
export { DEFAULT_PARAMS, NUDGE_PSEUDO_COUNT } from './params.ts'
export { SAFETY_CODES, USER_RULE_CODES, decide, isSafety, isUserRule } from './decide.ts'
export {
  bucketOf,
  countInterrupts,
  createState,
  nudge,
  observeInterrupt,
  observeOutcome,
  processProbability,
  stepBudget,
} from './state.ts'
export { logRow } from './log.ts'

// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/alerts 的出口（决策记录 0041）：价格告警的纯核心，不碰 DOM、浏览器存储、Node，浏览器与本机服务加载同一份。
// 告警的格式与编解码、用户与 Agent 的修改（applyAlertAction）、判定（findTriggers）与结果的记录（recordAlerts）都在这里；
// 界面上的中文名（条件、频率、窗口、状态）与条件的写法（describeRule）留在应用的 src/panels/kit/alerts.ts。
export type * from './types.ts'
export {
  ALERT_CONDITIONS,
  ALERT_HISTORY_BARS,
  ALERT_INTERVALS,
  BAR_REPEATS,
  MAX_ALERT_BARS,
  MAX_ALERT_REQUEST,
  ALERT_REPEATS,
  ALERT_STATUSES,
  ALERT_WINDOWS,
  MAX_ACTIVE_ALERTS,
  MAX_ALERT_LOG,
  MAX_ALERT_NOTE,
  MAX_ALERTS,
  conditionKind,
  isPercent,
} from './rules.ts'
export { applyAlertAction, decodeAlerts, dueAlerts, recordAlerts } from './book.ts'
export { createTrail, createWatch, crossed, findTriggers, type Trail, type Watch } from './judge.ts'
export {
  alertHoldsAt,
  createBarState,
  decideBar,
  drawingAt,
  ruleHoldsAt,
  seriesOf,
  type BarRow,
  type BarState,
  type Columns,
} from './bars.ts'
export { fillPlaceholders, type PlaceholderContext } from './message.ts'
export * from './ashare-rules.ts'
export {
  BATCH_NAMES,
  BATCH_OVER,
  createAshareEngine,
  type AshareEngine,
  type AshareHit,
  type AshareInput,
  type BoardRow,
  type ChangeRow,
  type HitDetail,
  type MarketRow,
} from './ashare-judge.ts'

// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/alerts 的出口（决策记录 0041）：价格告警的纯核心，不碰 DOM、浏览器存储、Node，浏览器与本机服务加载同一份。
// 告警的格式与编解码、用户与 Agent 的修改（applyAlertAction）、判定（findTriggers）与结果的记录（recordAlerts）都在这里；
// 界面上的中文名（条件、频率、窗口、状态）与条件的写法（describeRule）留在应用的 src/panels/kit/alerts/alerts.ts。
export type * from './types.ts'
export {
  ALERT_CONDITIONS,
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
export { applyAlertAction, decodeAlerts, dueAlerts, markSeen, recordAlerts, recordNotice } from './book.ts'
export {
  MAX_SKIPPED,
  MAX_WATCH_LABEL,
  WATCH_MINUTE_COOLDOWN_MS,
  checkWatch,
  holdsAt,
  isBand,
  isSignal,
  judgeClosed,
  judgeLive,
  watchDraftOf,
  type AlertLine,
  type AlertSeries,
  type AlertWatch,
  type AlertWatchDraft,
  type Hole,
  type Late,
  type LinePoint,
  type Missed,
  type Observed,
  type ScriptRunSpec,
  type SeriesInputs,
  type SignalPick,
  type TriggerWatch,
  type WatchData,
  type WatchFault,
  type WatchFaultCode,
  type WatchTiming,
} from './watch.ts'
export { createTrail, createWatch, crossed, findTriggers, type Trail, type Watch } from './judge.ts'
export {
  decodeLotTag,
  dueReminders,
  lotReminderPlan,
  blockStops,
  endExRight,
  rearmStops,
  lotsToEnd,
  roundToTick,
  type LotDue,
  type LotLevel,
  type LotPlan,
  type LotPlanInput,
} from './lots.ts'
export {
  ALERT_PLACEHOLDERS,
  alertContextFromTrigger,
  extractAlertPlaceholders,
  hasAlertPlaceholders,
  isJsonAlertTemplate,
  isKnownAlertPlaceholder,
  renderAlertMessage,
  type AlertBarSnapshot,
  type AlertPlaceholder,
  type AlertTemplateContext,
  type AlertTemplateOptions,
  type AlertTriggerLike,
} from './template.ts'

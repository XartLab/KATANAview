// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertRepeat, AlertRule, AlertStatus, ConditionKind } from './types.ts'

// #162 第一批补齐（#535）：条件照 TradingView 的价格告警与技术告警（穿越、上穿、下穿、高于、低于；进入、离开、在通道内、
// 在通道外；上涨、下跌、上涨 %、下跌 %，2026-10-22 读自其帮助中心），频率照 TradingView 补「每分钟最多一次」。
// 上涨下跌的窗口按时间不按根数：告警跟账户走，不挂在某张图的周期上。
// 这里只有各项的 id；界面上的中文名在应用的 src/panels/kit/alerts/alerts.ts（CONDITIONS、REPEATS、WINDOWS、STATUSES），顺序与这里一致。

/** 同时生效的上限照 OpenMarket Plus 的 50 个；记录留最近 200 条。 */
export const MAX_ACTIVE_ALERTS = 50
export const MAX_ALERTS = 200
export const MAX_ALERT_LOG = 200
export const MAX_ALERT_NOTE = 200
export const MAX_REF = 32
export const MINUTE = 60_000

export const ALERT_CONDITIONS: readonly AlertCondition[] = [
  'cross',
  'above',
  'below',
  'greater',
  'less',
  'chgAbove',
  'chgBelow',
  'chgGreater',
  'chgLess',
  'avgAbove',
  'avgBelow',
  'enter',
  'exit',
  'inside',
  'outside',
  'up',
  'down',
  'upPct',
  'downPct',
]
export const ALERT_REPEATS: readonly AlertRepeat[] = ['once', 'every', 'minute']
/** 移动类的窗口（毫秒）：1 分钟到 1 天。 */
export const ALERT_WINDOWS: readonly number[] = [
  MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  60 * MINUTE,
  240 * MINUTE,
  1440 * MINUTE,
]
export const ALERT_STATUSES: readonly AlertStatus[] = ['active', 'triggered', 'stopped', 'expired']

const KIND: Record<AlertCondition, ConditionKind> = {
  cross: 'level',
  above: 'level',
  below: 'level',
  greater: 'level',
  less: 'level',
  enter: 'channel',
  exit: 'channel',
  inside: 'channel',
  outside: 'channel',
  up: 'move',
  down: 'move',
  upPct: 'move',
  downPct: 'move',
  chgAbove: 'change',
  chgBelow: 'change',
  chgGreater: 'change',
  chgLess: 'change',
  avgAbove: 'average',
  avgBelow: 'average',
}
export const conditionKind = (condition: AlertCondition) => KIND[condition]
/** 一下子的事（穿过、进出通道）；其余是状态，成立期间一直成立。 */
export const EVENTS: ReadonlySet<AlertCondition> = new Set([
  'cross',
  'above',
  'below',
  'enter',
  'exit',
  'chgAbove',
  'chgBelow',
  'avgAbove',
  'avgBelow',
])
/** 一下子的事还是一种状态：界面写「每次」的说明用。 */
export const isEvent = (condition: AlertCondition) => EVENTS.has(condition)
export const isPercent = (condition: AlertCondition) => condition === 'upPct' || condition === 'downPct'

export const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
export const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
export const isPrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
export const oneOf = <T>(options: readonly T[], value: unknown): value is T =>
  (options as readonly unknown[]).includes(value)

/** 日涨跌幅的下限：价格到不了 0，跌幅到不了 100%。上限不设：新股首日、加密货币一天涨几倍都有。 */
export const MIN_CHANGE = -100

/** 只留这种条件用得上的：不是通道的没有上沿，不是移动类的没有窗口，分时均价类没有阈值。 */
export const ruleOf = (rule: AlertRule): AlertRule => ({
  condition: rule.condition,
  price: conditionKind(rule.condition) === 'average' ? 0 : rule.price,
  upper: conditionKind(rule.condition) === 'channel' ? rule.upper : null,
  window: conditionKind(rule.condition) === 'move' ? rule.window : null,
})

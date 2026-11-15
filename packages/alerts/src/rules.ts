// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertRepeat, AlertRule, AlertStatus, ConditionKind } from './types.ts'

// #162 第一批补齐（#535）：条件照 TradingView 的价格告警与技术告警（穿越、上穿、下穿、高于、低于；进入、离开、在通道内、
// 在通道外；上涨、下跌、上涨 %、下跌 %，2026-10-22 读自其帮助中心），频率照 TradingView 补「每分钟最多一次」。
// 上涨下跌的窗口按时间不按根数：告警跟账户走，不挂在某张图的周期上。
// 这里只有各项的 id；界面上的中文名在应用的 src/panels/kit/alerts.ts（CONDITIONS、REPEATS、WINDOWS、STATUSES），顺序与这里一致。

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
/** 按周期判定的告警的四种触发（TradingView 的 Only once、每次、Once per bar close、Once per minute）。 */
export const BAR_REPEATS: readonly AlertRepeat[] = ['once', 'every', 'close', 'minute']
/**
 * 告警周期（#1991）：取 OKX 原生 K 线周期里常用的几档（服务 exchanges/okx/mapping.ts 的 NATIVE_BARS，周期名同图表包）。
 * 服务按这个周期订 K 线，跟哪张图开着什么周期无关。
 */
export const ALERT_INTERVALS: readonly string[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D']
/**
 * 服务为一个（品种, 周期）留多少根：OKX 近期 K 线一页 300 根（exchanges/okx/adapter.ts），取一页就够、不用翻页；
 * 移动类的 n 最多 MAX_ALERT_BARS，余下的给指标脚本预热。两个数都是起步值，够不够待测（#2018）。
 */
export const ALERT_HISTORY_BARS = 300
export const MAX_ALERT_BARS = 200
/** 多条件最多几条（含主条件）：起步值，待定（#2018）。 */
export const MAX_ALERT_RULES = 5
/** 自选告警最多盯多少个品种：起步值，待定（#2018）。 */
export const MAX_WATCHLIST_SYMBOLS = 100
/** 脚本模块（base64）的上限：脚本最多 64 页内存是运行时的事，这里只挡住离谱的大小；起步值，待定（#2018）。 */
export const MAX_SCRIPT_WASM = 192 * 1024
export const MAX_ALERT_NAME = 100
export const MAX_ALERT_MESSAGE = 1000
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
}
export const conditionKind = (condition: AlertCondition) => KIND[condition]
/** 一下子的事（穿过、进出通道）；其余是状态，成立期间一直成立。 */
export const EVENTS = new Set<AlertCondition>(['cross', 'above', 'below', 'enter', 'exit'])
export const isPercent = (condition: AlertCondition) => condition === 'upPct' || condition === 'downPct'

export const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
export const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
export const isPrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
export const oneOf = <T>(options: readonly T[], value: unknown): value is T =>
  (options as readonly unknown[]).includes(value)

/** 只留这种条件用得上的：不是通道的没有上沿，不是移动类的没有窗口。 */
export const ruleOf = (rule: AlertRule): AlertRule => ({
  condition: rule.condition,
  price: rule.price,
  upper: conditionKind(rule.condition) === 'channel' ? rule.upper : null,
  window: conditionKind(rule.condition) === 'move' ? rule.window : null,
})

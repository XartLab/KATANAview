// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertWatch, AlertWatchDraft, TriggerWatch } from './watch.ts'

// 价格告警的数据形状（#40、#535）。界面上的中文名（条件、频率、窗口、状态）不在包里，在应用的 src/panels/kit/alerts/alerts.ts。

/**
 * 价位类：cross 穿越（哪个方向都算）、above 上穿、below 下穿（这三个是一下子的事）；greater 高于、less 低于（是一种状态）。
 * 通道类（price 是下沿、upper 是上沿）：enter 进入、exit 离开（一下子的事）；inside 在通道内、outside 在通道外（状态）。
 * 移动类（price 是幅度、window 是窗口）：up / down 在窗口内从最低涨了 / 从最高跌了这么多，upPct / downPct 按百分比（状态）。
 * signal 出现信号（策略信号、指标标记），只有按 K 线判定的提醒有（watch.ts），price 用不上、是 0。
 */
export type AlertCondition =
  | 'cross'
  | 'above'
  | 'below'
  | 'greater'
  | 'less'
  | 'enter'
  | 'exit'
  | 'inside'
  | 'outside'
  | 'up'
  | 'down'
  | 'upPct'
  | 'downPct'
  | 'signal'
export type ConditionKind = 'level' | 'channel' | 'move' | 'signal'
/**
 * once：触发一次就停（已触发）；every：每次发生（状态类是每次由不成立变成成立）触发一次，一直生效；
 * minute：照 TradingView 的 Once per minute，发生或成立期间最多每分钟一次。
 */
export type AlertRepeat = 'once' | 'every' | 'minute'
/** 照 TradingView：生效、已触发停止、手动停止、已过期。 */
export type AlertStatus = 'active' | 'triggered' | 'stopped' | 'expired'

/** 条件本身：价位（或下沿、或幅度）、上沿（只有通道类有）、窗口（只有移动类有，毫秒）。 */
export type AlertRule = { condition: AlertCondition; price: number; upper: number | null; window: number | null }

export type PriceAlert = AlertRule & {
  id: string
  symbol: string
  repeat: AlertRepeat
  /** 到这一刻还没触发（或 every 一直到这一刻）就过期；null 不过期。 */
  expiresAt: number | null
  note: string
  status: AlertStatus
  createdAt: number
  /** 从这一刻起看（新建、编辑、恢复的那一刻）：之前的成交只当起点，不触发。 */
  armedAt: number
  /** 最近一次触发的时刻。 */
  triggeredAt: number | null
  /** 有它的按 K 线判定（指标、画线、策略信号，watch.ts）；没有的是逐笔判定的价格提醒。 */
  watch?: AlertWatch
}

/** 触发记录的一条：哪条告警、什么时候、当时的价格。告警删了记录还留着，所以带上品种与条件。 */
export type AlertTrigger = AlertRule & {
  id: string
  alert: string
  symbol: string
  at: number
  last: number
  watch?: TriggerWatch
}

/** 判定那一侧报上来的一次触发。 */
export type AlertHit = { id: string; at: number; last: number; watch?: TriggerWatch }

export type AlertBook = { alerts: PriceAlert[]; log: AlertTrigger[] }

export type AlertDraft = {
  symbol: string
  condition: AlertCondition
  price: number
  upper?: number | null
  window?: number | null
  repeat?: AlertRepeat
  expiresAt?: number | null
  note?: string
  watch?: AlertWatchDraft
}

export type AlertAction =
  | ({ type: 'create' } & AlertDraft)
  /** 编辑（照 TradingView：改过的告警重新生效）。 */
  | { type: 'edit'; id: string; patch: Partial<AlertDraft> }
  /** 图上的参数、画线改了，提醒跟着换（不改状态，停着的还停着）；orphan 是图上的已经删了。 */
  /** 图上松手了、新的还没送到：先不判（换好的 follow 会跟着来）。 */
  | { type: 'changing'; id: string }
  | { type: 'follow'; id: string; watch?: AlertWatchDraft; orphan: boolean }
  | { type: 'stop'; id: string }
  | { type: 'resume'; id: string }
  | { type: 'delete'; id: string }
  | { type: 'clearLog' }

/**
 * 给用户看的文字的消息描述符（#1537）：包不引 Lingui 运行时，文字写成带 i18n 注释（行内块注释，内容是 i18n）的 `{ id, message }`，
 * Lingui 的抽取器照样抽进文案目录，应用里渲染时用 `i18n._(描述符)` 翻。id 以 `alerts.` 开头，必须是字符串字面量；message 是中文源文，占位符写 `{名字}`。
 */
export type Message = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number>>
}

/** 形状同 panels/kit 的 ActionResult（告警包在面板之下，不引用它），文字是消息描述符，由应用翻成当前语言。 */
export type AlertResult = { ok: true; message?: Message; id?: string } | { ok: false; message: Message }

export type AlertOutcome = { book: AlertBook; result: AlertResult }

/** 一个价：成交（逐笔）或行情推送的那一刻。 */
export type Tick = { time: number; price: number }

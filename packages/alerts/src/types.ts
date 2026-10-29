// SPDX-License-Identifier: AGPL-3.0-only
// 价格告警的数据形状（#40、#535）。界面上的中文名（条件、频率、窗口、状态）不在包里，在应用的 src/panels/kit/alerts.ts。

/**
 * 价位类：cross 穿越（哪个方向都算）、above 上穿、below 下穿（这三个是一下子的事）；greater 高于、less 低于（是一种状态）。
 * 通道类（price 是下沿、upper 是上沿）：enter 进入、exit 离开（一下子的事）；inside 在通道内、outside 在通道外（状态）。
 * 移动类（price 是幅度、window 是窗口）：up / down 在窗口内从最低涨了 / 从最高跌了这么多，upPct / downPct 按百分比（状态）。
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
export type ConditionKind = 'level' | 'channel' | 'move'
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
}

/** 触发记录的一条：哪条告警、什么时候、当时的价格。告警删了记录还留着，所以带上品种与条件。 */
export type AlertTrigger = AlertRule & {
  id: string
  alert: string
  symbol: string
  at: number
  last: number
}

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
}

export type AlertAction =
  | ({ type: 'create' } & AlertDraft)
  /** 编辑（照 TradingView：改过的告警重新生效）。 */
  | { type: 'edit'; id: string; patch: Partial<AlertDraft> }
  | { type: 'stop'; id: string }
  | { type: 'resume'; id: string }
  | { type: 'delete'; id: string }
  | { type: 'clearLog' }

/** 形状同 panels/kit 的 ActionResult（告警包在面板之下，不引用它）。 */
export type AlertResult = { ok: true; message?: string; id?: string } | { ok: false; message: string }

export type AlertOutcome = { book: AlertBook; result: AlertResult }

/** 一个价：成交（逐笔）或行情推送的那一刻。 */
export type Tick = { time: number; price: number }

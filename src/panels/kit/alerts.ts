// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertRepeat, AlertRule, AlertStatus } from '@katanaview/alerts'
import { conditionKind, isPercent } from '@katanaview/alerts'
import { msg, plural, t } from '@lingui/core/macro'
import { textOf, type Text } from '../../i18n/text'
import type { AverageReadiness } from '../../connections/average-readiness'

// 价格告警（#40）界面上的中文名：条件、频率、窗口、状态，与条件的写法（describeRule）。
// 告警本身（格式、编解码、增删改、判定）在 @katanaview/alerts（决策记录 0041）；这几张表的顺序与包里的 id 列表一致。

const MINUTE = 60_000

export const CONDITIONS: readonly (readonly [AlertCondition, Text])[] = [
  ['cross', msg`穿越`],
  ['above', msg`上穿`],
  ['below', msg`下穿`],
  ['greater', msg`高于`],
  ['less', msg`低于`],
  ['enter', msg`进入通道`],
  ['exit', msg`离开通道`],
  ['inside', msg`在通道内`],
  ['outside', msg`在通道外`],
  ['up', msg`上涨`],
  ['down', msg`下跌`],
  ['upPct', msg`上涨 %`],
  ['downPct', msg`下跌 %`],
  ['chgGreater', msg`日涨跌幅高于`],
  ['chgLess', msg`日涨跌幅低于`],
  ['chgAbove', msg`日涨跌幅上穿`],
  ['chgBelow', msg`日涨跌幅下穿`],
  ['avgAbove', msg`价上穿分时均价`],
  ['avgBelow', msg`价下穿分时均价`],
]

export const REPEATS: readonly (readonly [AlertRepeat, Text])[] = [
  ['once', msg`一次`],
  ['every', msg`每次`],
  ['minute', msg`每分钟`],
]
/** 移动类的窗口：1 分钟到 1 天。 */
export const WINDOWS: readonly (readonly [number, Text])[] = [
  [MINUTE, msg`1 分钟`],
  [5 * MINUTE, msg`5 分钟`],
  [15 * MINUTE, msg`15 分钟`],
  [60 * MINUTE, msg`1 小时`],
  [240 * MINUTE, msg`4 小时`],
  [1440 * MINUTE, msg`1 天`],
]
export const STATUSES: readonly (readonly [AlertStatus, Text])[] = [
  ['active', msg`生效`],
  ['triggered', msg`已触发`],
  ['stopped', msg`已停止`],
  ['expired', msg`已过期`],
]

export const conditionName = (condition: AlertCondition) => textOf(CONDITIONS.find(([id]) => id === condition)![1])
export const statusName = (status: AlertStatus) => textOf(STATUSES.find(([id]) => id === status)![1])
export const windowName = (window: number) => {
  const found = WINDOWS.find(([ms]) => ms === window)
  return found ? textOf(found[1]) : t`${plural(window / MINUTE, { one: '# 分钟', other: '# 分钟' })}`
}

/** 涨跌幅的写法：正数带「+」，「+3%」「-2.5%」「0%」。 */
export const formatChangePct = (value: number) => `${value > 0 ? '+' : ''}${value}%`

/**
 * 「上穿 96,500」「进入通道 95,000–96,000」「上涨 2% / 1 小时」「日涨跌幅上穿 +3%」「价上穿分时均价」：
 * 价格怎么写由调用方给（知不知道品种精度）。
 */
export function describeRule(rule: AlertRule, format: (value: number) => string): string {
  const name = conditionName(rule.condition)
  switch (conditionKind(rule.condition)) {
    case 'channel':
      return `${name} ${format(rule.price)}–${format(rule.upper!)}`
    case 'move': {
      const amount = isPercent(rule.condition) ? `${rule.price}%` : format(rule.price)
      return `${name.replace(' %', '')} ${amount} / ${windowName(rule.window!)}`
    }
    case 'level':
      return `${name} ${format(rule.price)}`
    case 'change':
      return `${name} ${formatChangePct(rule.price)}`
    case 'average':
      return name
  }
}

/**
 * 分时均价类告警现在为什么不判（#2725 评审）：判定那一侧补当天成交的状态（connections/average-readiness.ts）。能判、没在判定的是 null。
 */
export function averageReadinessText(state: AverageReadiness | null): string | null {
  switch (state) {
    case 'loading':
      return t`正在补今天开盘以来的逐笔，补齐前不判断`
    case 'partial':
      return t`今天开盘以来的逐笔补不全，今天不判断，下一个交易日起判断`
    case 'no-trades':
      return t`数据源没有逐笔，算不了当日均价，不判断`
    default:
      return null
  }
}

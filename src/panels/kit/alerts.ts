// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertRepeat, AlertRule, AlertStatus } from '@katanaview/alerts'
import { conditionKind, isPercent } from '@katanaview/alerts'

// 价格告警（#40）界面上的中文名：条件、频率、窗口、状态，与条件的写法（describeRule）。
// 告警本身（格式、编解码、增删改、判定）在 @katanaview/alerts（决策记录 0041）；这几张表的顺序与包里的 id 列表一致。

const MINUTE = 60_000

export const CONDITIONS: readonly (readonly [AlertCondition, string])[] = [
  ['cross', '穿越'],
  ['above', '上穿'],
  ['below', '下穿'],
  ['greater', '高于'],
  ['less', '低于'],
  ['enter', '进入通道'],
  ['exit', '离开通道'],
  ['inside', '在通道内'],
  ['outside', '在通道外'],
  ['up', '上涨'],
  ['down', '下跌'],
  ['upPct', '上涨 %'],
  ['downPct', '下跌 %'],
]

export const REPEATS: readonly (readonly [AlertRepeat, string])[] = [
  ['once', '一次'],
  ['every', '每次'],
  ['minute', '每分钟'],
]
/** 移动类的窗口：1 分钟到 1 天。 */
export const WINDOWS: readonly (readonly [number, string])[] = [
  [MINUTE, '1 分钟'],
  [5 * MINUTE, '5 分钟'],
  [15 * MINUTE, '15 分钟'],
  [60 * MINUTE, '1 小时'],
  [240 * MINUTE, '4 小时'],
  [1440 * MINUTE, '1 天'],
]
export const STATUSES: readonly (readonly [AlertStatus, string])[] = [
  ['active', '生效'],
  ['triggered', '已触发'],
  ['stopped', '已停止'],
  ['expired', '已过期'],
]

export const conditionName = (condition: AlertCondition) => CONDITIONS.find(([id]) => id === condition)![1]
export const statusName = (status: AlertStatus) => STATUSES.find(([id]) => id === status)![1]
export const repeatName = (repeat: AlertRepeat) => REPEATS.find(([id]) => id === repeat)![1]
export const windowName = (window: number) => WINDOWS.find(([ms]) => ms === window)?.[1] ?? `${window / MINUTE} 分钟`

/** 「上穿 96,500」「进入通道 95,000–96,000」「上涨 2% / 1 小时」：价格怎么写由调用方给（知不知道品种精度）。 */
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
  }
}

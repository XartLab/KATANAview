// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertDrawing, AlertRepeat, AlertRule, AlertSeries, AlertStatus } from '@katanaview/alerts'
import { conditionKind, isPercent } from '@katanaview/alerts'
import { msg, plural, t } from '@lingui/core/macro'
import { textOf, type Text } from '../../i18n/text'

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
]

export const REPEATS: readonly (readonly [AlertRepeat, Text])[] = [
  ['once', msg`一次`],
  ['every', msg`每次`],
  ['minute', msg`每分钟`],
]
/** 按周期判定的告警的触发（照 TradingView 的 Only once / 每次 / Once per bar close / Once per minute），顺序同包里的 BAR_REPEATS。 */
export const BAR_REPEAT_NAMES: readonly (readonly [AlertRepeat, Text])[] = [
  ['once', msg`只一次`],
  ['every', msg`每次`],
  ['close', msg`收盘一次`],
  ['minute', msg`每分钟一次`],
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

const seriesName = (series: AlertSeries) =>
  series.kind === 'price' ? t`价格` : `${series.script.name} · ${series.script.outputs[series.output] ?? series.output}`
const drawingName = (drawing: AlertDrawing) =>
  drawing.kind === 'hline'
    ? t`水平线`
    : drawing.kind === 'trend'
      ? t`趋势线`
      : drawing.kind === 'channel'
        ? t`平行通道`
        : t`矩形`

/**
 * 「上穿 96,500」「进入通道 95,000–96,000」「上涨 2% / 1 小时」：价格怎么写由调用方给（知不知道品种精度）。
 * 按周期判定的告警写成「RSI · RSI 上穿 70」「快线 上穿 慢线」「价格 上穿 趋势线」「上涨 2% / 5 根」。
 */
export function describeRule(rule: AlertRule, format: (value: number) => string): string {
  const name = conditionName(rule.condition)
  const subject = rule.subject && rule.subject.kind !== 'price' ? `${seriesName(rule.subject)} ` : ''
  if (rule.target?.kind === 'series') return `${subject || `${t`价格`} `}${name} ${seriesName(rule.target.series)}`
  if (rule.target?.kind === 'drawing') return `${subject || `${t`价格`} `}${name} ${drawingName(rule.target.drawing)}`
  if (rule.bars) {
    const amount = isPercent(rule.condition) ? `${rule.price}%` : format(rule.price)
    return `${subject}${name.replace(' %', '')} ${amount} / ${t`${plural(rule.bars, { one: '# 根', other: '# 根' })}`}`
  }
  if (subject) return `${subject}${describeRule({ ...rule, subject: undefined }, format)}`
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

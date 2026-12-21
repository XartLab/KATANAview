// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertRepeat, AlertRule, AlertStatus, AlertTrigger } from '@katanaview/alerts'
import { conditionKind, isPercent } from '@katanaview/alerts'
import { msg, plural, t } from '@lingui/core/macro'
import { pricePrecision, type PricedInstrument } from '@katanaview/market/rules'
import { textOf, type Text } from '../../../i18n/text'

// 价格告警（#40）界面上的中文名：条件、频率、窗口、状态，与条件的写法（describeRule）。
// 告警本身（格式、编解码、增删改、判定）在 @katanaview/alerts（决策记录 0041）；这几张表的顺序与包里的 id 列表一致。

const MINUTE = 60_000

/**
 * 点位提醒里的价格（条件价、现价、触发价）显示几位小数：跟全应用同一个来源 pricePrecision（ETF 3 位、股票 2 位）；
 * 品种目录里没有这只时是 null（formatPrice 按数值自己定）。告警面板与新建告警的对话框都从这里取。
 */
export const alertPrecision = (instrument: PricedInstrument | null | undefined, at?: number): number | null =>
  instrument ? pricePrecision(instrument, at) : null

export const CONDITIONS: readonly (readonly [AlertCondition, Text])[] = [
  ['cross', msg`穿越`],
  ['above', msg`上穿`],
  ['below', msg`下穿`],
  ['greater', msg`高于`],
  ['less', msg`低于`],
  ['chgAbove', msg`日涨跌幅上穿`],
  ['chgBelow', msg`日涨跌幅下穿`],
  ['chgGreater', msg`日涨跌幅高于`],
  ['chgLess', msg`日涨跌幅低于`],
  ['avgAbove', msg`上穿分时均价`],
  ['avgBelow', msg`下穿分时均价`],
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
  ['once', msg`仅一次`],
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

/** 「+3%」「-2.5%」「0%」；digits 给了就写满几位小数（行情读数用 2 位，用户填的阈值照原样）。 */
export const formatChange = (value: number, digits?: number): string => {
  const text = digits === undefined ? String(value) : value.toFixed(digits)
  return `${Number(text) > 0 ? '+' : ''}${text}%`
}

/** 命中时跟阈值比的那个数怎么写：「涨跌幅 +3.02%」「均价 18.23」；价位、通道、移动类比的就是成交价，是 null。 */
export function readingText(
  trigger: Pick<AlertTrigger, 'condition' | 'reading'>,
  format: (value: number) => string,
): string | null {
  if (trigger.reading === undefined) return null
  const kind = conditionKind(trigger.condition)
  if (kind === 'change') return t`涨跌幅 ${formatChange(trigger.reading, 2)}`
  return kind === 'average' ? t`均价 ${format(trigger.reading)}` : null
}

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
    case 'change':
      return `${name} ${formatChange(rule.price)}`
    case 'average':
      return name
  }
}

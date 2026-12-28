// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PriceLine, PriceLineInput } from '@katanaview/chart'
import { conditionKind, type AlertCondition, type PriceAlert } from '@katanaview/alerts'

// 图上的告警线（#40，照 TradingView）：这个品种的告警各一条虚线，通道类上沿下沿各一条（#535），上涨下跌没有线（不是一个价位）；
// 价格轴上写「告警 ↑」这类，生效的能上下拖着改价，松手时交给 onMoved 存（走 alertAction 的 edit）。
// 设置里关了「只画生效的」时不生效的也画，用淡的颜色、不能拖（照 TradingView 的 Only active alerts 关掉时）。
// 这里只管跟告警对上：多的摘掉、少的加上、价格、标题、颜色变了的改。

/** 图上告警线的 id 前缀：单击 / 双击事件的 hovered 以它开头就是告警线。 */
export const ALERT_LINE = 'alert:'
/** 通道上沿那条线在 id 后面多这一截。 */
const UPPER = ':upper'

export type AlertLine = { line: PriceLine; stop: () => void }
/** 拖的是哪条边：price 是价位或通道下沿，upper 是通道上沿。 */
export type AlertEdge = 'price' | 'upper'

const MARKS: Partial<Record<AlertCondition, string>> = {
  cross: '↕',
  above: '↑',
  below: '↓',
  greater: '>',
  less: '<',
  atLeast: '≥',
  atMost: '≤',
}
const title = (alert: PriceAlert, edge: AlertEdge) =>
  // 持仓提醒（#3067）的止盈、止损线写明是哪一条。
  alert.lot?.role === 'target'
    ? t`止盈 ${MARKS[alert.condition] ?? ''}`
    : alert.lot?.role === 'stop'
      ? t`止损 ${MARKS[alert.condition] ?? ''}`
      : conditionKind(alert.condition) === 'channel'
        ? edge === 'upper'
          ? t`提醒 通道上沿`
          : t`提醒 通道下沿`
        : t`提醒 ${MARKS[alert.condition] ?? ''}`

/** lines 里一条线的键：告警的 id，上沿那条多一截。 */
export const alertLineKey = (id: string, edge: AlertEdge) => (edge === 'upper' ? `${id}${UPPER}` : id)

/** 图上 hovered 的 id 是哪条告警（上沿那条也对到告警本身）；不是告警线是 null。 */
export const alertOfLine = (hovered: string | null | undefined): string | null =>
  hovered?.startsWith(ALERT_LINE) ? hovered.slice(ALERT_LINE.length).replace(UPPER, '') : null

export function syncAlertLines(
  lines: Map<string, AlertLine>,
  alerts: readonly PriceAlert[],
  chart: { createPriceLine(input: PriceLineInput): PriceLine },
  colors: { active: string; inactive: string },
  onMoved: (id: string, price: number, edge: AlertEdge) => void,
): void {
  const want = new Map<string, { alert: PriceAlert; edge: AlertEdge; price: number }>()
  for (const alert of alerts) {
    const kind = conditionKind(alert.condition)
    // 看指标、画线的没有固定价位（画线本身就在图上）；日期类的 price 是时刻，不是价位。
    if (kind === 'move' || kind === 'date' || alert.watch) continue
    want.set(alert.id, { alert, edge: 'price', price: alert.price })
    if (kind === 'channel') want.set(alertLineKey(alert.id, 'upper'), { alert, edge: 'upper', price: alert.upper! })
  }
  for (const [key, entry] of lines) {
    if (want.has(key)) continue
    entry.stop()
    entry.line.remove()
    lines.delete(key)
  }
  for (const [key, { alert, edge, price }] of want) {
    const active = alert.status === 'active'
    const look = {
      price,
      title: title(alert, edge),
      color: active ? colors.active : colors.inactive,
      // 持仓提醒的线不能拖：参数在批次里整组改（#3078）。
      draggable: active && !alert.lot,
    }
    const existing = lines.get(key)
    if (existing) {
      const options = existing.line.options()
      if ((Object.keys(look) as (keyof typeof look)[]).some((name) => options[name] !== look[name]))
        existing.line.applyOptions(look)
      continue
    }
    const line = chart.createPriceLine({ ...look, lineStyle: 'dashed', id: `${ALERT_LINE}${key}` })
    const stop = line.subscribeDrag(({ phase, price: next }) => {
      if (phase === 'end' && !alert.lot) onMoved(alert.id, next, edge)
    })
    lines.set(key, { line, stop })
  }
}

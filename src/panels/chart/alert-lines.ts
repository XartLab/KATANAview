// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineInput } from '@katanaview/chart'
import type { PriceAlert } from '../kit/alerts'

// 图上的告警线（#40，照 TradingView）：这个品种生效的告警各一条虚线，价格轴上写「告警 ↑ / ↓」，能上下拖着改价，
// 松手时交给 onMoved 存（走 alertAction 的 edit）。这里只管跟告警对上：多的摘掉、少的加上、价格或条件变了的改。

/** 图上告警线的 id 前缀：单击 / 双击事件的 hovered 以它开头就是告警线。 */
export const ALERT_LINE = 'alert:'

export type AlertLine = { line: PriceLine; stop: () => void }

const title = (alert: PriceAlert) => `告警 ${alert.condition === 'above' ? '↑' : '↓'}`

export function syncAlertLines(
  lines: Map<string, AlertLine>,
  alerts: readonly PriceAlert[],
  chart: { createPriceLine(input: PriceLineInput): PriceLine },
  color: string,
  onMoved: (id: string, price: number) => void,
): void {
  const keep = new Set(alerts.map((alert) => alert.id))
  for (const [id, entry] of lines) {
    if (keep.has(id)) continue
    entry.stop()
    entry.line.remove()
    lines.delete(id)
  }
  for (const alert of alerts) {
    const existing = lines.get(alert.id)
    if (existing) {
      const options = existing.line.options()
      if (options.price !== alert.price || options.title !== title(alert))
        existing.line.applyOptions({ price: alert.price, title: title(alert) })
      continue
    }
    const line = chart.createPriceLine({
      price: alert.price,
      color,
      lineStyle: 'dashed',
      title: title(alert),
      id: `${ALERT_LINE}${alert.id}`,
      draggable: true,
    })
    const stop = line.subscribeDrag(({ phase, price }) => {
      if (phase === 'end') onMoved(alert.id, price)
    })
    lines.set(alert.id, { line, stop })
  }
}

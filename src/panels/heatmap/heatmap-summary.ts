// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatQuantity } from '@katana-ui/react/quant/format'
import { joinClauses } from '../kit/summary-text'
import type { HeatmapStatus } from './heatmap-view'

// 热力图的读屏摘要（#474）：热力图画的是盘口挂单随时间的热度，不是成交，读屏用户要先知道这一点；再给最大挂单所在价位和现价。
// 没连上读「未连接」，不放样本数。

export function heatmapSummary(status: HeatmapStatus, last: number | null, precision: number): string {
  if (!status.live) return t`实时订单簿未连接`
  const kind = t`这是订单簿挂单的热度，不是成交`
  if (!status.ready || !status.summary) return joinClauses([kind, t`正在等订单簿`])
  const { price, amount, side } = status.summary
  const level = price.toFixed(precision)
  const size = formatQuantity(amount, 'base')
  const parts = [
    kind,
    side === 'bid' ? t`最大挂单在 ${level}（买单），量 ${size}` : t`最大挂单在 ${level}（卖单），量 ${size}`,
  ]
  if (last !== null) {
    const now = last.toFixed(precision)
    parts.push(t`现价 ${now}`)
  }
  parts.push(t`滚轮缩放时间，价格轴上滚轮缩放价格，拖动平移，双击回到实时`)
  return joinClauses(parts)
}

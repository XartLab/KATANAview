// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatQuantity } from '../kit/quantity-format'
import { joinClauses } from '../kit/summary-text'
import type { DomStatus } from './dom-painter'

// 市场深度的读屏摘要（#474）：画布对读屏隐藏，聚焦面板时作为描述读出最优买卖价与量、价差、现价。
// 结构取自 W3C WAI 的「短名称 + 长描述」（Complex images）与 Highcharts 的图表前摘要，2026-10-23 读自其文档；没连上读「未连接」，不放样本数。

/** 价格按品种的小数位写；量按币写（缩写与千分位同成交带）。 */
export function domSummary(status: DomStatus, last: number | null, precision: number): string {
  if (!status.live) return t`实时订单簿未连接`
  if (!status.ready || !status.summary) return t`正在等订单簿`
  const { bid, ask } = status.summary
  const parts: string[] = []
  if (bid) {
    const price = bid[0].toFixed(precision)
    const amount = formatQuantity(bid[1], 'base')
    parts.push(t`买一 ${price}，量 ${amount}`)
  } else parts.push(t`没有买单`)
  if (ask) {
    const price = ask[0].toFixed(precision)
    const amount = formatQuantity(ask[1], 'base')
    parts.push(t`卖一 ${price}，量 ${amount}`)
  } else parts.push(t`没有卖单`)
  if (bid && ask) {
    const spread = (ask[0] - bid[0]).toFixed(precision)
    parts.push(t`价差 ${spread}`)
  }
  if (last !== null) {
    const price = last.toFixed(precision)
    parts.push(t`现价 ${price}`)
  }
  parts.push(t`滚轮看远处的档位`)
  return joinClauses(parts)
}

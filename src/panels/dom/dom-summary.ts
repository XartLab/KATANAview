// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatQuantity } from '@katana-ui/react/quant/format'
import { joinClauses } from '../kit/summary-text'
import type { SymbolLevel } from '../kit/symbol-levels'
import type { DomOrderMark } from './dom-orders'
import type { DomStatus } from './dom-painter'

// 市场深度的读屏摘要（#474）：画布对读屏隐藏，聚焦面板时作为描述读出最优买卖价与量、价差、现价。
// 结构取自 W3C WAI 的「短名称 + 长描述」（Complex images）与 Highcharts 的图表前摘要，2026-10-23 读自其文档；没连上读「未连接」，不放样本数。

/** 价格按品种的小数位写；量按币写（缩写与千分位同成交带）。 */
export function domSummary(
  status: DomStatus,
  last: number | null,
  precision: number,
  /** 我们自己挂着的委托（点价下单，#1700）和品种的最小变动价位：写进摘要，读屏与测试都读得到「哪个价挂了多少」。 */
  mine: { orders: readonly DomOrderMark[]; tick: number } | null = null,
  /** 同品种的告警与图上的水平线（#741）：价格列里画了标记，读屏也读得到「哪个价有什么」。 */
  levels: readonly SymbolLevel[] = [],
): string {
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
  if (mine && mine.orders.length > 0) {
    const list = mine.orders
      .map((order) => {
        const side = order.side === 'buy' ? t`买` : t`卖`
        const kind = order.stop ? t`止损` : t`限价`
        const price = (order.ticks * mine.tick).toFixed(precision)
        return t`${side} ${kind} ${order.qty} @ ${price}`
      })
      .join(', ')
    parts.push(t`我的挂单：${list}`)
  }
  if (levels.length > 0) {
    const list = levels
      .map((level) => {
        const price = level.price.toFixed(precision)
        const name = level.kind === 'alert' ? t`告警` : (level.text ?? t`水平线`)
        return t`${name} ${price}`
      })
      .join(', ')
    parts.push(t`价位：${list}`)
  }
  parts.push(t`滚轮看远处的档位`)
  return joinClauses(parts)
}

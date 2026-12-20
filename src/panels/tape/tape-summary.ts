// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatTime } from '../../time/format'
import { formatQuantity } from '@katana-ui/react/quant/format'
import { joinClauses } from '../kit/table/summary-text'
import type { TapeSummaryTrade } from './tape-painter'

// 成交带的读屏摘要（#474，接在 #472 的状态描述后面）：现价（最新一笔的价）与最近 3 笔，最新的在前。没有成交读「还没有成交」。

export function tapeSummary(recent: readonly TapeSummaryTrade[], precision: number): string {
  if (recent.length === 0) return t`还没有成交`
  const price = recent[0].price.toFixed(precision)
  const count = recent.length
  const rows = recent.map((trade) => {
    const side = trade.side === 'buy' ? t`买` : trade.side === 'sell' ? t`卖` : t`成交`
    const at = formatTime(trade.time)
    const cost = trade.price.toFixed(precision)
    const amount = formatQuantity(trade.amount, 'base')
    return t`${at} ${side} ${cost}，量 ${amount}`
  })
  const list = joinClauses(rows)
  return joinClauses([t`现价 ${price}`, t`最近 ${count} 笔，最新的在前：${list}`])
}

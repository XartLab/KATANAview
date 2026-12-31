// SPDX-License-Identifier: AGPL-3.0-only
import { formatAvgPrice } from '@katanaview/ledger'
import type { TimelineEvent } from '@katana-ui/react/blocks'
import { i18n } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { sideName } from '../run-center-model'
import { uniqueFills } from './analysis'
import type { BoardFill, OrderRef, StrategyInstance, StrategyView } from './types'

const statusLabels = new Map([
  ['ACCEPTED', msg`已接单`],
  ['SUBMITTED', msg`已提交`],
  ['PARTIALLY_FILLED', msg`部分成交`],
  ['FILLED', msg`已成交`],
  ['PENDING_CANCEL', msg`待撤`],
  ['PENDING_UPDATE', msg`待改单`],
  ['TRIGGERED', msg`已触发`],
  ['CANCELLED', msg`已撤`],
  ['CANCELED', msg`已撤`],
  ['REJECTED', msg`已拒绝`],
  ['DENIED', msg`已拦截`],
  ['EXPIRED', msg`已过期`],
])

export function orderStatus(value: string) {
  const label = statusLabels.get(value)
  return label ? i18n._(label) : value
}

/** Nautilus 的 OrderType；认不得的原样写。 */
export function orderTypeName(type: string): string {
  switch (type) {
    case 'MARKET':
      return t`市价单`
    case 'LIMIT':
      return t`限价单`
    case 'STOP_MARKET':
      return t`止损市价单`
    case 'STOP_LIMIT':
      return t`止损限价单`
    case 'MARKET_IF_TOUCHED':
      return t`触价市价单`
    case 'LIMIT_IF_TOUCHED':
      return t`触价限价单`
    case 'TRAILING_STOP_MARKET':
      return t`跟踪止损市价单`
    case 'TRAILING_STOP_LIMIT':
      return t`跟踪止损限价单`
    default:
      return type
  }
}

export type ActivityEvent = TimelineEvent & { detail: string; fill?: BoardFill; order?: OrderRef }

// 与账户仓位表共用加权均价格式（#336）。只格式化读数，追踪与成本仍取原始值。
export function averageText(instance: StrategyInstance | null, ref: string, value: string | null) {
  return value === null ? '—' : formatAvgPrice(value, instance?.pricePlaces?.get(ref) ?? null)
}

export function quantityText(instance: StrategyInstance | null, ref: string, value: string, fromLedger = false) {
  if (!fromLedger && instance?.rawQuantitySymbols?.includes(ref)) return t`${value} 原量`
  const unit = instance?.quantityUnits?.get(ref)
  return unit ? `${value} ${unit}` : value
}

export function inspectActivity(event: ActivityEvent, view: Pick<StrategyView, 'pickFill' | 'pickOrder' | 'order'>) {
  if (event.fill) {
    view.pickFill(event.fill)
    return 'trades'
  }
  if (event.order) {
    view.pickOrder(event.order)
    return 'orders'
  }
  // 被网关拦下的单可能没有委托，先解除其他订单对审计表的筛选。
  if (view.order) view.pickOrder(null)
  return 'journal'
}

function orderKind(status: string) {
  if (status === 'REJECTED' || status === 'DENIED') return 'alert'
  if (status === 'EXPIRED') return 'anomaly'
  if (status === 'CANCELED' || status === 'CANCELLED') return 'notice'
  return 'run'
}

// 只取快照里订单的末次回执、去重成交和网关拒单。审计表另有追踪步骤，不能重复算成新事件。
export function instanceActivity(instance: StrategyInstance) {
  const events: ActivityEvent[] = []
  const fills = uniqueFills(instance.fills)
  function add(at: number | null, event: Omit<ActivityEvent, 'at'>) {
    if (at !== null && Number.isFinite(new Date(at).getTime())) events.push({ ...event, at })
  }
  for (const row of instance.orders) {
    add(row.tsLast, {
      id: JSON.stringify(['order', row.instrumentId, row.clientOrderId]),
      kind: orderKind(row.orderStatus),
      label: orderStatus(row.orderStatus),
      detail: sideName(row.orderSide),
      symbol: row.instrumentId,
      ref: row.clientOrderId,
      order: row,
    })
  }
  for (const fill of fills) {
    const side = fill.orderSide === 'BUY' ? 'buy' : fill.orderSide === 'SELL' ? 'sell' : undefined
    const qty = quantityText(instance, fill.instrumentId, fill.lastQty, fill.fromLedger)
    add(fill.tsEvent, {
      id: JSON.stringify(['fill', fill.instrumentId, fill.clientOrderId, fill.tradeId]),
      // KatanaUI 缺方向时默认画买入三角，未知方向改用普通更新标记。
      kind: side ? 'fill' : 'run',
      side,
      label: fill.fromLedger ? t`台账成交` : t`成交`,
      detail: `${sideName(fill.orderSide)} ${qty} @ ${fill.lastPx}`,
      symbol: fill.instrumentId,
      ref: `${fill.clientOrderId} · ${fill.tradeId}`,
      fill,
    })
  }
  for (const row of instance.audit) {
    add(row.time, { id: row.id, kind: 'alert', label: row.label, detail: row.detail, ref: row.clientOrderId })
  }
  events.sort((a, b) => b.at - a.at)
  const missing = instance.orders.length + fills.length + instance.audit.length - events.length
  return { events, fillCount: fills.length, missing }
}

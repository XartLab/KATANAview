// SPDX-License-Identifier: AGPL-3.0-only
import { zoneOffsetMs, zonedParts } from '@katanaview/chart'
import { formatAvgPrice } from '@katanaview/ledger'
import type { TimelineEvent } from '@katana-ui/react/blocks'
import { i18n } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { formatDate } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone'
import { sideName } from '../run-center-model'
import { uniqueFills } from './analysis'
import type { BoardFill, StrategyInstance, StrategyView } from './types'

const statusLabels = new Map([
  ['ACCEPTED', msg`已接单`],
  ['SUBMITTED', msg`已提交`],
  ['PARTIALLY_FILLED', msg`部分成交`],
  ['FILLED', msg`已成交`],
  ['PENDING_CANCEL', msg`待撤`],
  ['CANCELED', msg`已撤`],
  ['REJECTED', msg`已拒绝`],
  ['DENIED', msg`已拦截`],
  ['EXPIRED', msg`已过期`],
])

export function orderStatus(value: string) {
  const label = statusLabels.get(value)
  return label ? i18n._(label) : value
}

export type ActivityEvent = TimelineEvent & { detail: string; fill?: BoardFill; orderId?: string }

// 与账户仓位表共用加权均价格式（#336）。只格式化读数，追踪与成本仍取原始值。
export function averageText(instance: StrategyInstance | null, ref: string, value: string | null) {
  return value === null ? '—' : formatAvgPrice(value, instance?.pricePlaces?.get(ref) ?? null)
}

export function quantityText(instance: StrategyInstance | null, ref: string, value: string, fromLedger = false) {
  if (!fromLedger && instance?.rawQuantitySymbols?.includes(ref)) return t`${value} 原量`
  const unit = instance?.quantityUnits?.get(ref)
  return unit ? `${value} ${unit}` : value
}

export function inspectActivity(event: ActivityEvent, view: Pick<StrategyView, 'pickFill' | 'pickOrder' | 'orderId'>) {
  if (event.fill) {
    view.pickFill(event.fill)
    return 'trades'
  }
  if (event.orderId !== undefined) {
    view.pickOrder(event.orderId)
    return 'orders'
  }
  // 被网关拦下的单可能没有委托，先解除其他订单对审计表的筛选。
  if (view.orderId) view.pickOrder(null)
  return 'journal'
}

function orderKind(status: string) {
  if (status === 'REJECTED' || status === 'DENIED') return 'alert'
  if (status === 'EXPIRED') return 'anomaly'
  if (status === 'CANCELED') return 'notice'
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
      orderId: row.clientOrderId,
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

export function activityDay(events: ActivityEvent[], zone: DisplayZone, id: string | null) {
  const current = events.find((event) => event.id === id) ?? events[0]
  const days = new Map<string, ActivityEvent[]>()
  for (const event of events) {
    const date = formatDate(event.at, zone)
    const rows = days.get(date)
    if (rows) rows.push(event)
    else days.set(date, [event])
  }
  const day = current ? formatDate(current.at, zone) : ''
  return { current, day, days, events: days.get(day) ?? [] }
}

// activityDay 给出同日、时间倒序的事件。轴的右端是末次事件所在分钟的下一分钟。
// 夏令时切换日同一钟点可能重复，跨偏移时不收窄。
export function activityWindow(rows: readonly Pick<ActivityEvent, 'at'>[], zone: DisplayZone) {
  const first = rows.at(-1)
  const last = rows[0]
  if (!first || !last || zoneOffsetMs(first.at, zone) !== zoneOffsetMs(last.at, zone)) return null
  const start = zonedParts(first.at, zone)
  const end = zonedParts(last.at, zone)
  return [start.hour * 60 + start.minute, end.hour * 60 + end.minute + 1] as const
}

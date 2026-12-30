// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { bracketEntryOf, dec, exitLegOf, LIVE_ORDER_STATES, type Order } from '@katanaview/ledger'
import type { ConfirmRequest } from '../kit/order/confirm-rule'
import { noteResult } from '../kit/order/trade-note'
import type { PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { accountText, readAccounts } from './ledger-view'

// 批量撤单的唯一入口（图上热键 E / Z / X、交易线右键菜单、快捷交易的撤全部与盘口两边的 ×，#3677）：
// 撤到止损、让仓位失去保护时先确认；只撤普通挂单直接发。

/**
 * 从交易所同步来的单：台账只记限价或市价，认不出它是不是止损限价、移动止损。网关下的单带意图号、止盈止损带 exit、
 * 算法单的子单带父单号，那些类型是准的。
 */
const unknownType = (order: Order) =>
  !!order.exchangeOrderId &&
  !order.intentId &&
  !order.exit &&
  !order.parentId &&
  (order.type === 'limit' || order.type === 'market')

export type CancelFilter = { side?: 'buy' | 'sell'; kind?: 'limit' | 'stop'; orders?: string[] }

/**
 * 撤掉这张会不会让仓位失去保护：止损腿和减仓方向的止损单算。止盈单、开仓的条件单不算；
 * 还没成交的入场单连同它自己的止损一起撤，也不算（还没有仓位）。台账里暂时没有仓位而单子只减仓的也算：成交回报可能还没到。
 */
function losesProtection(order: Order, going: readonly Order[], held: readonly { qty: string }[]): boolean {
  const leg = exitLegOf(order)?.leg
  if (leg === 'takeProfit') return false
  if (leg !== 'stopLoss' && order.type !== 'stop' && order.type !== 'stop_limit') return false
  const guards = held.some((row) => (order.side === 'sell' ? dec(row.qty).gt(0) : dec(row.qty).lt(0)))
  if (guards) return true
  const entry = bracketEntryOf(order)
  if (going.some((item) => item.id === entry && dec(item.filledQty).isZero())) return false
  return leg === 'stopLoss' || order.reduceOnly === true
}

export function cancelOrders(
  host: PanelHost,
  ctx: Pick<PanelContext, 'instance' | 'openPanelDialog'>,
  scope: { accountId: string; instrument: string },
  filter: CancelFilter = {},
  /** 怎么问：默认开面板的 orderConfirm 对话框（图表注册了它）；盘口类面板用自己的确认框。 */
  confirm: (request: ConfirmRequest) => void = (request) => ctx.openPanelDialog('orderConfirm', request),
): void {
  const { accountId, instrument } = scope
  const send = (orders?: string[]) =>
    void noteResult(
      ctx.instance.id,
      host.execution.cancelAll(accountId, instrument, orders ? { ...filter, orders } : filter),
    )
  // 锁着时网关本来就不撤保护单。
  if (host.execution.store.state.locked) return send()
  // 筛法同网关的 cancelAll。
  const going = (host.ledger.queryAll({ kind: 'orders', account: accountId }) as Order[]).filter(
    (order) =>
      order.instrument === instrument &&
      LIVE_ORDER_STATES.includes(order.state) &&
      (!filter.side || order.side === filter.side) &&
      (!filter.kind ||
        (filter.kind === 'limit' ? order.type === 'limit' : order.type === 'stop' || order.type === 'stop_limit')),
  )
  const held = host.execution.positions(accountId).filter((row) => row.instrument === instrument)
  const stops = going.filter((order) => losesProtection(order, going, held)).length
  // 认不出类型的按止损处理：先问。
  const unknown = going.filter(unknownType).length
  if (stops === 0 && unknown === 0) return send()
  const account = readAccounts(host.ledger).find((item) => item.id === accountId)
  const total = going.length
  const counted =
    stops > 0 ? t`${instrument} 撤 ${total} 张挂单，其中 ${stops} 张是止损` : t`${instrument} 撤 ${total} 张挂单`
  const note = unknown > 0 ? [t`类型未知 ${unknown} 张（交易所同步来的单，可能是止损）`] : []
  // 只撤框里数过的这几张：框开着时新挂的止损不能跟着撤掉
  const listed = going.map((order) => order.id)
  const request: ConfirmRequest = {
    side: 'sell',
    title: stops > 0 ? t`撤单会撤掉止损` : t`撤单可能撤掉止损`,
    description: t`止损撤掉以后，仓位就没有这道保护了。`,
    confirmLabel: t`确认撤单`,
    lines: [counted, ...note, account ? accountText(account) : accountId],
    run: () => send(listed),
  }
  confirm(request)
}

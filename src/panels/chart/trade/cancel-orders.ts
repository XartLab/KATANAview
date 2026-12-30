// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { bracketEntryOf, dec, exitLegOf, type Order } from '@katanaview/ledger'
import type { PanelHost } from '../../kit/host'
import { noteResult } from '../../kit/order/trade-note'
import type { ConfirmRequest } from '../../kit/order/confirm-rule'
import type { PanelContext } from '../../kit/types'
import { accountText, readAccounts } from '../../ledger-tables/ledger-view'
import type { TradeScope } from './trade-actions'
import { isLive } from './trade-overlay'

// 图上批量撤单的唯一入口（热键 E / Z / X 与交易线右键菜单，#3677）：撤到止损、让仓位失去保护时先确认；只撤普通挂单直接发。

export type CancelFilter = { side?: 'buy' | 'sell'; kind?: 'limit' | 'stop' }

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
  scope: TradeScope,
  filter: CancelFilter = {},
): void {
  const { accountId, instrument } = scope
  const send = () => void noteResult(ctx.instance.id, host.execution.cancelAll(accountId, instrument, filter))
  // 锁着时网关本来就不撤保护单。
  if (host.execution.store.state.locked) return send()
  // 筛法同网关的 cancelAll。
  const going = (host.ledger.queryAll({ kind: 'orders', account: accountId }) as Order[]).filter(
    (order) =>
      order.instrument === instrument &&
      isLive(order) &&
      (!filter.side || order.side === filter.side) &&
      (!filter.kind ||
        (filter.kind === 'limit' ? order.type === 'limit' : order.type === 'stop' || order.type === 'stop_limit')),
  )
  const held = host.execution.positions(accountId).filter((row) => row.instrument === instrument)
  const stops = going.filter((order) => losesProtection(order, going, held)).length
  if (stops === 0) return send()
  const account = readAccounts(host.ledger).find((item) => item.id === accountId)
  const total = going.length
  const request: ConfirmRequest = {
    side: 'sell',
    title: t`撤单会撤掉止损`,
    description: t`止损撤掉以后，仓位就没有这道保护了。`,
    confirmLabel: t`确认撤单`,
    lines: [t`${instrument} 撤 ${total} 张挂单，其中 ${stops} 张是止损`, account ? accountText(account) : accountId],
    run: send,
  }
  ctx.openPanelDialog('orderConfirm', request)
}

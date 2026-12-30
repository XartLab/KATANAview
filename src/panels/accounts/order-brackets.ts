// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { bracketEntryOf, dec, exitLegOf, type Intent, type Ledger } from '@katanaview/ledger'
import type { PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { readLiveOrders } from '../ledger-tables/ledger-view'
import { manageable, viewedAccount } from './position-action'

// 与网关的 legsOfEntry 一致，只读这张入场单的腿，不把同品种仓位保护或另一张单算进去。
export function readBracketEntries(ledger: Ledger, accountId: string) {
  const orders = readLiveOrders(ledger).filter((o) => o.accountId === accountId)
  const intents = ledger.queryAll({ kind: 'intents', account: accountId }) as Intent[]
  const opening = new Set(intents.filter((i) => !i.request.reduceOnly).map((i) => i.id))
  return orders.flatMap((order) => {
    const price = order.price ?? order.stopPrice
    if (
      order.state !== 'working' ||
      order.slice ||
      !dec(order.filledQty).isZero() ||
      order.type === 'market' ||
      !price ||
      order.parentId ||
      bracketEntryOf(order) ||
      exitLegOf(order) ||
      !order.intentId ||
      !opening.has(order.intentId)
    )
      return []
    const legs = orders.filter(
      (o) => o.instrument === order.instrument && o.parentId === order.id && bracketEntryOf(o) === order.id,
    )
    const stop = legs.find((o) => o.type === 'stop')
    const current = {
      takeProfit: legs.find((o) => o.type === 'limit')?.price ?? null,
      stopLoss: stop?.stopPrice ?? null,
      autoStop: stop?.exit?.auto,
    }
    return [
      {
        id: order.id,
        accountId,
        instrument: order.instrument,
        side: order.side,
        qty: order.qty,
        price,
        current,
        version: JSON.stringify([
          order.id,
          order.rev,
          order.intentId,
          order.type,
          order.side,
          order.qty,
          order.price,
          order.stopPrice,
          legs.map((o) => [o.id, o.rev, o.qty, o.price, o.stopPrice, o.triggerPxType]),
        ]),
      },
    ]
  })
}
export type BracketEntry = ReturnType<typeof readBracketEntries>[number]

export function checkBracketEntry(host: PanelHost, ctx: PanelContext, entry: BracketEntry) {
  const view = viewedAccount(host, ctx)
  const account = view?.account
  if (
    !view ||
    view.settings.accountTab !== 'orders' ||
    view.settings.orderHistory ||
    !account ||
    account.id !== entry.accountId
  )
    return t`所选账户或委托页已变化，请返回当前委托重新操作`
  const execution = host.execution
  if (
    account.source !== 'paper' ||
    !manageable(account) ||
    !execution.store.state.connected ||
    !execution.tradable(account) ||
    !execution.canAttachBrackets(account)
  )
    return t`当前模拟账户不可用，请检查交易连接`
  const current = readBracketEntries(host.ledger, account.id).find((o) => o.id === entry.id)
  if (
    !current ||
    execution.isUnverified(entry.id) ||
    current.instrument !== entry.instrument ||
    current.version !== entry.version
  )
    return t`挂单或止盈止损已变化，请核对当前委托后重新操作`
  return null
}

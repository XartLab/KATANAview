// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import type { PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { pickTradeAccount, tradableAccounts } from '../kit/order/trade-accounts'
import { readAccounts, readLiveOrders, readPositions } from '../ledger-tables/ledger-view'
import type { CloseLeg } from '../ledger-tables/position-book'
import { selectedAccount } from './account-data'

export type PositionAction = { action: 'close' | 'protect'; leg: CloseLeg; version: string }

export function manageable(account: Account) {
  return (
    (account.source === 'paper' || account.source === 'replay' || account.source === 'sim') &&
    !account.venue?.bit &&
    account.external?.provider !== 'bit' &&
    account.positionMode === 'netting' &&
    !account.venue?.hedge
  )
}

// 点击与确认各读一次当前面板及台账。相同数量也可能是平掉后又开的仓，必须核对原批次。
// 全平会撤同品种挂单，保护会改写现有出场单，挂单增减或改价也要重新确认。
export function positionVersion(host: PanelHost, ctx: PanelContext, leg: CloseLeg): string | null {
  const { workspace, prefs } = host.store.get()
  const settings = workspace.workspaces
    .find((w) => w.id === ctx.workspaceId)
    ?.layout.panes.flatMap((pane) => pane.widgets)
    .find((widget) => widget.id === ctx.instance.id)?.config.settings
  if (
    !settings ||
    settings.privacy ||
    settings.accountList ||
    leg.leg !== 'net' ||
    !host.execution.store.state.connected
  )
    return null
  const accounts = readAccounts(host.ledger).filter((a) => a.archivedAt === null)
  const viewed = selectedAccount(
    accounts,
    settings.account,
    settings.account ? null : pickTradeAccount(tradableAccounts(host, accounts), prefs.tradeAccount),
  )
  if (
    !viewed ||
    viewed.id !== leg.accountId ||
    !manageable(viewed) ||
    !host.execution.tradable(viewed) ||
    viewed.venue?.mismatch.some((m) => m.instrument === leg.instrument)
  )
    return null
  const matches = (item: { accountId: string; instrument: string }) =>
    item.accountId === leg.accountId && item.instrument === leg.instrument
  const held = readPositions(host.ledger).find((p) => matches(p) && p.leg === 'net')
  if (!held?.lots.length || held.qty !== leg.qty) return null
  const orders = readLiveOrders(host.ledger)
    .filter(matches)
    // 适配器批次落库前 rev 可能还没更新，保护价和在途量直接核对。
    .map((o) => [o.id, o.rev, o.side, o.type, o.state, o.qty, o.filledQty, o.price, o.stopPrice, o.triggerPxType])
  return JSON.stringify([held.lots, orders])
}

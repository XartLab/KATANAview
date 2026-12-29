// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Account } from '@katanaview/ledger'
import type { PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { pickTradeAccount, tradableAccounts } from '../kit/order/trade-accounts'
import { readAccounts, readLiveOrders, readPositions } from '../ledger-tables/ledger-view'
import type { CloseLeg } from '../ledger-tables/position-book'
import { selectedAccount } from './account-data'

type PositionVersion = { lots: string; orders: string }
export type PositionAction = { action: 'close' | 'protect'; leg: CloseLeg; version: PositionVersion }
const blocked = (error: string) => ({ error, version: null })

export function manageable(account: Account) {
  return (
    (account.source === 'paper' || account.source === 'replay' || account.source === 'sim') &&
    !account.venue?.bit &&
    account.external?.provider !== 'bit' &&
    account.positionMode === 'netting' &&
    !account.venue?.hedge
  )
}

export function viewedAccount(host: PanelHost, ctx: PanelContext) {
  const { workspace, prefs } = host.store.get()
  const settings = workspace.workspaces
    .find((w) => w.id === ctx.workspaceId)
    ?.layout.panes.flatMap((pane) => pane.widgets)
    .find((widget) => widget.id === ctx.instance.id)?.config.settings
  if (!settings || settings.privacy || settings.accountList || settings.allAccounts) return null
  const accounts = readAccounts(host.ledger).filter((a) => a.archivedAt === null)
  const viewed = selectedAccount(
    accounts,
    settings.account,
    settings.account ? null : pickTradeAccount(tradableAccounts(host, accounts), prefs.tradeAccount),
  )
  return { settings, account: viewed }
}

// 点击与确认各读一次当前面板及台账。相同数量也可能是平掉后又开的仓，必须核对原批次。
// 全平会撤同品种挂单，保护会改写现有出场单，挂单增减或改价也要重新确认。
export function checkPosition(host: PanelHost, ctx: PanelContext, leg: CloseLeg, previous?: PositionVersion) {
  const view = viewedAccount(host, ctx)
  const viewed = view?.account
  if (!view) return blocked(t`账户明细已关闭，请回到仓位行重新操作`)
  if (leg.leg !== 'net') return blocked(t`对冲账户的分腿还不能单独平`)
  if (!host.execution.store.state.connected) return blocked(t`交易服务已断开，请恢复连接后重试`)
  if (!viewed || viewed.id !== leg.accountId) return blocked(t`所选账户已变化，请核对账户后重新操作`)
  if (!manageable(viewed) || !host.execution.tradable(viewed)) return blocked(t`当前账户不可交易，请检查账户连接状态`)
  if (viewed.venue?.mismatch.some((m) => m.instrument === leg.instrument))
    return blocked(t`该品种的持仓与交易所不符，请核对仓位`)
  const matches = (item: { accountId: string; instrument: string }) =>
    item.accountId === leg.accountId && item.instrument === leg.instrument
  const held = readPositions(host.ledger).find((p) => matches(p) && p.leg === 'net' && p.mode === leg.mode)
  if (!held?.lots.length) return blocked(t`该仓位已不存在，请返回仓位列表`)
  if (held.qty.startsWith('-') !== leg.qty.startsWith('-')) return blocked(t`持仓方向已改变，请核对仓位后重新操作`)
  if (held.qty !== leg.qty) return blocked(t`持仓数量已从 ${leg.qty} 变为 ${held.qty}，请重新确认`)
  const orders = readLiveOrders(host.ledger)
    .filter(matches)
    // 适配器批次落库前 rev 可能还没更新，保护价和在途量直接核对。
    .map((o) => [o.id, o.rev, o.side, o.type, o.state, o.qty, o.filledQty, o.price, o.stopPrice, o.triggerPxType])
  const version = { lots: JSON.stringify(held.lots), orders: JSON.stringify(orders) }
  if (previous && previous.lots !== version.lots) return blocked(t`原持仓批次已变化，请返回仓位行重新操作`)
  if (previous && previous.orders !== version.orders) return blocked(t`该品种的挂单已变化，请核对当前委托后重新操作`)
  return { error: null, version }
}

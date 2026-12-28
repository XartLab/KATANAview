// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Account, Ledger, Order } from '@katanaview/ledger'
import type { LiquidationNotice } from '../../execution/liquidations'
import { instrumentCode } from '../../panels/ledger-tables/ledger-view'
import type { ConsoleController } from '../../workspace/store'
import { desktopPermission } from './alert-notify'

// 强平说什么：页内弹出的一条与系统通知共用。

const what = (order: Order) => {
  const code = instrumentCode(order.instrument)
  return order.side === 'sell' ? t`${code} 多 ${order.qty}` : t`${code} 空 ${order.qty}`
}

export function liquidationText(ledger: Ledger, { accountId, orders }: LiquidationNotice) {
  const accounts = ledger.query({ kind: 'accounts' }) as Account[]
  const name = accounts.find((account) => account.id === accountId)?.name ?? accountId
  return {
    title: orders.length === 1 ? t`模拟盘强平：${what(orders[0]!)}` : t`模拟盘强平：同一次平掉 ${orders.length} 张单`,
    text:
      orders.length === 1
        ? `${name} · ${orders[0]!.comment}`
        : `${name} · ${orders.map((order) => `${what(order)} @ ${order.avgPrice ?? '—'}`).join(t`；`)}`,
  }
}

/** 开着「系统通知」且有权限时发一条系统通知。 */
export function notifyLiquidation(
  controller: Pick<ConsoleController, 'store'>,
  ledger: Ledger,
  notice: LiquidationNotice,
) {
  if (!controller.store.state.prefs.alertPrefs.desktop || desktopPermission() !== 'granted') return
  const { title, text } = liquidationText(ledger, notice)
  const notification = new Notification(title, { body: text, tag: notice.orders[0]!.id })
  notification.onclick = () => window.focus()
}

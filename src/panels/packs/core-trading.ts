// SPDX-License-Identifier: AGPL-3.0-only
import { accountsSpec } from '../accounts/spec'
import { journalSpec } from '../journal/spec'
import { limitUpOrdersSpec } from '../limit-up-orders/spec'
import { lossLimitsSpec } from '../loss-limits/spec'
import { orderTicketSpec } from '../order-ticket/spec'
import { ordersSpec } from '../orders/spec'
import { todayField } from '../kit/today-view'
import { embeddedBookColumns, isBookColumn } from '../positions/embedded-book'
import { positionsSpec } from '../positions/spec'
import { rebalanceSpec } from '../rebalance/spec'
import { replayTradingSpec } from '../replay-trading/spec'
import { riskBoardSpec } from '../risk-board/spec'
import { todaySpec } from '../today/spec'
import { tradesSpec } from '../trades/spec'
import { lazyBody } from '../kit/lazy-body'
import type { PanelSpec } from '../kit/types'
import { panelPack } from './define'

export const tradingAccountSpec: PanelSpec = {
  ...accountsSpec,
  Body: lazyBody(() => import('./TradingAccount'), 'TradingAccount'),
  tabs: [...accountsSpec.tabs, ...journalSpec.tabs, ...positionsSpec.tabs],
  fields: [
    ...accountsSpec.fields.map((field) =>
      field.key === 'account'
        ? { ...field, resetOnChange: ['trip', 'instrument', 'playbook', 'currency', 'source'] }
        : field,
    ),
    ...journalSpec.fields.filter((field) => field.key !== 'account' && field.key !== 'navAccount'),
    ...positionsSpec.fields.filter((field) => field.key !== 'sort' && field.key !== todayField.key),
  ],
  columns: [...(accountsSpec.columns ?? []), ...(journalSpec.columns ?? []), ...embeddedBookColumns],
  dialogs: { ...positionsSpec.dialogs, ...accountsSpec.dialogs },
  columnInView: (id, { settings }) => {
    if (settings.accountList) return accountsSpec.columns?.some((column) => column.id === id) ?? false
    if (settings.allAccounts) return isBookColumn(id)
    return settings.accountTab === 'journal' && (journalSpec.columns?.some((column) => column.id === id) ?? false)
  },
}

export const coreTrading = panelPack('core-trading', [
  orderTicketSpec,
  limitUpOrdersSpec,
  tradingAccountSpec,
  positionsSpec,
  ordersSpec,
  tradesSpec,
  journalSpec,
  lossLimitsSpec,
  riskBoardSpec,
  todaySpec,
  rebalanceSpec,
  replayTradingSpec,
])
